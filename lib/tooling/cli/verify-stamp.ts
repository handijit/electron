import { createHash } from "node:crypto";
import { join } from "node:path";

import { BUILD_TARGET_VARIABLE } from "../target";
import { runOrFail } from "./system";
import type { System } from "./system";

/** What a stamp names: the verified content and the tools it was measured with. */
type VerifiedState = {
  readonly key: string;
  readonly commit: string;
  readonly tree: string;
};

type Stamp = {
  readonly commit: string;
  readonly tree: string;
  readonly verifiedAt: string;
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
  const key = sha256(
    JSON.stringify({
      tree,
      dependencies: sha256(installed),
      node: system.nodeVersion,
      electron: electronVersion(system),
      platform: `${system.platform}-${system.arch}`,
    })
  );
  return { key, commit, tree };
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

/**
 * The program's full verification (`npm run verify`), once per content: with `reuse` a stamp of
 * the same key skips it. The production build and `check-deps` come first, so a dependency the
 * package would miss stops it at once, not at the release after the long tests. A pass on a clean tree that did not change while it ran records a stamp.
 * AGENT_GUIDE section 4, ELECTRON_APP sections 17 and 18.
 */
const verifyOnce = (
  system: System,
  {
    reuse,
    forceFlag = "--verify",
  }: { readonly reuse: boolean; readonly forceFlag?: string }
): void => {
  const { name } = JSON.parse(
    system.readText(join(system.cwd, "package.json"))
  ) as { name: string };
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
    return;
  }
  if (before === undefined)
    system.log("  ! not a clean committed tree: verified, but not stamped");
  // Seconds before the long tests: a package that would be missing from the installed program.
  runOrFail(system, "npx", ["electron-vite", "build"], {
    env: { [BUILD_TARGET_VARIABLE]: "production" },
  });
  runOrFail(system, "npx", ["handijit-desktop", "check-deps"]);
  runOrFail(system, "npm", ["run", "verify"]);
  if (before === undefined || path === undefined) return;
  if (verifiedState(system)?.key !== before.key) {
    system.log("  ! the tree changed while verifying: not stamped");
    return;
  }
  const stamp: Stamp = {
    commit: before.commit,
    tree: before.tree,
    verifiedAt: new Date(system.now()).toISOString(),
  };
  system.writeText(path, `${JSON.stringify(stamp)}\n`);
  system.log(`  verified ${before.commit.slice(0, 12)}: stamped`);
};

export { stampFolder, verifiedState, verifyOnce };
