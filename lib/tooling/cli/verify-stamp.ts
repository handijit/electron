import { createHash } from "node:crypto";
import { join } from "node:path";

import { BUILD_TARGET_VARIABLE } from "../target";
import { runOrFail } from "./system";
import type { System } from "./system";
import { verifyE2e } from "./verify-e2e";
import type { VerifiedContent } from "./verify-e2e";

/** What a stamp names: the verified content and the tools it was measured with. */
type VerifiedState = VerifiedContent & { readonly tree: string };

type Stamp = {
  readonly commit: string;
  readonly tree: string;
  readonly verifiedAt: string;
  /** What a person's word (`--touches`) left out of the run. */
  readonly narrowed?: readonly string[];
};

const sha256 = (text: string): string =>
  createHash("sha256").update(text).digest("hex");

const git = (system: System, args: readonly string[]): string | undefined => {
  const result = system.run("git", args, { quiet: true });
  return result.status === 0 ? result.stdout.trim() : undefined;
};

const readOptional = (system: System, path: string): string => {
  try {
    return system.readText(path);
  } catch {
    return "";
  }
};

const electronVersion = (system: System): string => {
  try {
    const manifest = JSON.parse(
      system.readText(system.resolve("electron/package.json"))
    ) as { version?: string };
    return manifest.version ?? "";
  } catch {
    return "";
  }
};

/**
 * The state of a clean working tree whose content is HEAD's: the key is HEAD's TREE hash (the
 * same content in any clone), the installed dependencies (npm's hidden lockfile, else the
 * lockfile), Node's and Electron's versions and the machine. Undefined when the tree is not
 * clean or not a git tree: such content is never stamped nor trusted.
 */
const verifiedState = (system: System): VerifiedState | undefined => {
  if (git(system, ["status", "--porcelain"]) !== "") return undefined;
  const tree = git(system, ["rev-parse", "HEAD^{tree}"]);
  const commit = git(system, ["rev-parse", "HEAD"]);
  if (!tree || !commit) return undefined;
  const installed =
    readOptional(
      system,
      join(system.cwd, "node_modules", ".package-lock.json")
    ) || readOptional(system, join(system.cwd, "package-lock.json"));
  const tools = {
    dependencies: sha256(installed),
    node: system.nodeVersion,
    electron: electronVersion(system),
    platform: `${system.platform}-${system.arch}`,
  };
  return {
    key: sha256(JSON.stringify({ tree, ...tools })),
    commit,
    tree,
    environment: sha256(JSON.stringify(tools)),
  };
};

/** The machine-wide cache of verified content (shared by every clone on this computer). */
const stampFolder = (system: System, name: string): string => {
  const { env } = system;
  const home = env["HOME"] ?? env["USERPROFILE"] ?? "";
  const base =
    system.platform === "darwin"
      ? join(home, "Library", "Caches")
      : system.platform === "win32"
        ? (env["LOCALAPPDATA"] ?? join(home, "AppData", "Local"))
        : (env["XDG_CACHE_HOME"] ?? join(home, ".cache"));
  return join(base, "handijit", "verified", name.replace(/[^\w.-]/g, "_"));
};

const E2E = "electron-vite build && playwright test";

/**
 * The scripts before the e2e tests, when `verify` is the programs' own chain of `npm run …` that
 * ends with `test:e2e`; undefined for any other: it runs as it is written.
 */
const stepsBeforeE2e = (
  scripts: Readonly<Record<string, string>>
): readonly string[] | undefined => {
  const steps = (scripts["verify"] ?? "")
    .split(" && ")
    .map((step) => /^npm run ([\w:-]+)$/u.exec(step)?.[1]);
  return scripts["test:e2e"] === E2E &&
    steps.at(-1) === "test:e2e" &&
    !steps.includes(undefined)
    ? (steps.slice(0, -1) as readonly string[])
    : undefined;
};

/**
 * The program's full verification (`npm run verify`), once per content: with `reuse` a stamp of
 * the same key skips it. The production build and `check-deps` come first, so a dependency the
 * package would miss stops it at once, not at the release after the long tests. A pass on a clean tree that did not change while it ran records a stamp.
 * Lint, types, unit tests and the build always run; of the e2e tests only those that did not pass
 * yet on what they read (2.8, `verifyE2e`). AGENT_GUIDE sections 4 and 7, ELECTRON_APP sections
 * 17 and 18.
 */
const verifyOnce = (
  system: System,
  {
    reuse,
    forceFlag = "--verify",
    touches = [],
  }: {
    readonly reuse: boolean;
    readonly forceFlag?: string;
    /** The e2e tests a fix of the screens touches, by file or title: the others keep their pass. */
    readonly touches?: readonly string[];
  }
): void => {
  const { name, scripts = {} } = JSON.parse(
    system.readText(join(system.cwd, "package.json"))
  ) as { name: string; scripts?: Record<string, string> };
  const before = verifiedState(system);
  const path =
    before === undefined
      ? undefined
      : join(stampFolder(system, name), before.key);
  if (reuse && path !== undefined && system.exists(path)) {
    const stamp = JSON.parse(system.readText(path)) as Stamp;
    system.log(
      `  already verified at ${stamp.verifiedAt} on ${stamp.commit.slice(0, 12)} (same tree, dependencies, Node and Electron): not run again; ${forceFlag} forces it`
    );
    for (const each of stamp.narrowed ?? []) system.log(`  ! ${each}`);
    return;
  }
  if (before === undefined)
    system.log("  ! not a clean committed tree: verified, but not stamped");
  // Seconds before the long tests: a package that would be missing from the installed program.
  runOrFail(system, "npx", ["electron-vite", "build"], {
    env: { [BUILD_TARGET_VARIABLE]: "production" },
  });
  runOrFail(system, "npx", ["handijit-desktop", "check-deps"]);
  let narrowed: readonly string[] = [];
  const steps = before === undefined ? undefined : stepsBeforeE2e(scripts);
  if (before === undefined || steps === undefined) {
    if (touches.length > 0)
      system.log("  ! --touches is not taken: the whole verify runs");
    runOrFail(system, "npm", ["run", "verify"]);
  } else {
    for (const step of steps) runOrFail(system, "npm", ["run", step]);
    runOrFail(system, "npx", ["electron-vite", "build"]);
    narrowed = verifyE2e(system, {
      folder: stampFolder(system, name),
      state: before,
      reuse,
      touches,
      keyNow: () => verifiedState(system)?.key,
    });
  }
  if (before === undefined || path === undefined) return;
  if (verifiedState(system)?.key !== before.key) {
    system.log("  ! the tree changed while verifying: not stamped");
    return;
  }
  const stamp: Stamp = {
    commit: before.commit,
    tree: before.tree,
    verifiedAt: new Date(system.now()).toISOString(),
    ...(narrowed.length === 0 ? {} : { narrowed }),
  };
  system.writeText(path, `${JSON.stringify(stamp)}\n`);
  system.log(`  verified ${before.commit.slice(0, 12)}: stamped`);
};

export { stampFolder, verifiedState, verifyOnce };
