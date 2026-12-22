import { join } from "node:path";

import { fail, runOrFail } from "./system";
import type { System } from "./system";

/** What `release-all` is told. */
type ReleaseAllOptions = {
  /** The engine every program binds, exactly: `@handijitcom/engine-…@12.1.0`. */
  readonly engine: string;
  /** The programs' repositories, as paths from the working directory. */
  readonly programs: readonly string[];
  /** The release notes in the users' words (Turkish), one CHANGELOG line each. */
  readonly notes: readonly string[];
  /** A minor version (new features) instead of a patch. */
  readonly minor: boolean;
  /** Everything but the commit, the push and the upload: each program's dry run, then put back. */
  readonly dryRun: boolean;
  /** The company's day of the CHANGELOG's heading (`2026-12-20`); default the computer's. */
  readonly today?: string;
};

/** A program's next version: its patch, or its minor with the patch at 0. */
const nextVersion = (version: string, minor: boolean): string => {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(version);
  if (match === null) return fail(`not a release version: ${version}`);
  const [major, minorPart, patch] = match.slice(1).map(Number) as [
    number,
    number,
    number,
  ];
  return minor
    ? `${String(major)}.${String(minorPart + 1)}.0`
    : `${String(major)}.${String(minorPart)}.${String(patch + 1)}`;
};

/** The CHANGELOG with the version's dated entry first, under its title. */
const withEntry = (
  changelog: string,
  version: string,
  day: string,
  notes: readonly string[]
): string => {
  const entry = `## ${version} (${day})\n\n${notes.map((note) => `- ${note}`).join("\n")}\n\n`;
  const at = changelog.indexOf("\n## ");
  return at === -1
    ? `${changelog.trimEnd()}\n\n${entry}`
    : `${changelog.slice(0, at + 1)}${entry}${changelog.slice(at + 1)}`;
};

/** The engine's package name and version of `name@version`. */
const engineOf = (spec: string): { name: string; version: string } => {
  const at = spec.lastIndexOf("@");
  const name = spec.slice(0, at);
  const version = spec.slice(at + 1);
  if (at <= 0 || !/^\d+\.\d+\.\d+$/.test(version))
    return fail(`--engine takes a package and its version: ${spec}`);
  return { name, version };
};

/** The day on the computer's clock (`2026-12-20`). */
const localDay = (now: number): string => {
  const date = new Date(now);
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 10);
};

/**
 * The release of every program of an engine in one command (program-docs README "İş sırası",
 * handijit-api docs/yayin.md "Toplu yayın"), on the owner's Mac. Each program in turn, stopping at
 * the first that fails:
 *
 *   1. its repository is on master, clean and up to date (`git pull --rebase`);
 *   2. the engine bound to its version exactly (`npm install <engine>@<version> --save-exact`);
 *   3. its version raised (a patch, or a minor) and its CHANGELOG dated with the notes;
 *   4. committed, verified once (`handijit-desktop verify`: the clean tree is stamped) and pushed
 *      (the pre-push hook finds the stamp);
 *   5. `handijit-desktop release --dry-run`, then `handijit-desktop release`: the files on
 *      indir.handijit.com and a draft release at Han Dijit (`X-Release-Token`).
 *
 * Publishing stays a panel action (Programlar → the program → Yayınla), which also refreshes the
 * program page's cache; the command says which drafts wait. Each program's
 * `handijit-desktop publish-channel` then lets the installed programs see it. `dryRun` binds, raises and dates in
 * the working tree, runs each program's dry run, and puts the tree and its packages back
 * (`git checkout`, `npm ci`): nothing is committed, pushed or uploaded.
 */
const releaseAll = (system: System, options: ReleaseAllOptions): void => {
  const engine = engineOf(options.engine);
  if (options.programs.length === 0)
    fail("--programs names the programs' repositories (comma separated)");
  if (options.notes.length === 0)
    fail("--note says what changed for the users (Turkish), at least once");
  const day = options.today ?? localDay(system.now());
  const drafts: string[] = [];
  for (const program of options.programs) {
    const dir = join(system.cwd, program);
    const step = (title: string): void =>
      system.log(`\n> ${program}: ${title}`);
    const git = (args: readonly string[], quiet = true) =>
      runOrFail(system, "git", ["-C", dir, ...args], { quiet });
    const inDir = (command: string, args: readonly string[]) =>
      runOrFail(system, "sh", [
        "-c",
        `cd ${JSON.stringify(dir)} && ${[command, ...args].map((part) => JSON.stringify(part)).join(" ")}`,
      ]);

    step("repository");
    if (git(["rev-parse", "--abbrev-ref", "HEAD"]).stdout.trim() !== "master")
      fail(`${program} is not on master`);
    if (git(["status", "--porcelain"]).stdout.trim() !== "")
      fail(
        `${program} has uncommitted changes: release from a committed state`
      );
    git(["pull", "--rebase", "--quiet"]);
    // A run that stopped after a program's release commit is finished in that program: a new run
    // would raise its version a second time.
    const stopped = git(["log", "--format=%s", "origin/master..HEAD"])
      .stdout.split("\n")
      .find((subject) => subject.startsWith("release: "));
    if (stopped !== undefined)
      fail(
        `${program} has an unpushed release commit (${stopped}): finish it there with ` +
          "handijit-desktop verify, git push, handijit-desktop release --dry-run and " +
          "handijit-desktop release; a new run would raise its version again"
      );

    step(`engine ${engine.name}@${engine.version}`);
    inDir("npm", [
      "install",
      `${engine.name}@${engine.version}`,
      "--save-exact",
      "--no-audit",
      "--no-fund",
    ]);

    const manifestPath = join(dir, "package.json");
    const manifest = JSON.parse(system.readText(manifestPath)) as {
      name: string;
      version: string;
    };
    const version = nextVersion(manifest.version, options.minor);
    step(`version ${manifest.version} → ${version}`);
    system.writeText(
      manifestPath,
      `${JSON.stringify({ ...manifest, version }, null, 2)}\n`
    );
    const changelogPath = join(dir, "CHANGELOG.md");
    system.writeText(
      changelogPath,
      withEntry(system.readText(changelogPath), version, day, options.notes)
    );

    if (options.dryRun) {
      step("dry run");
      inDir("npx", ["handijit-desktop", "release", "--dry-run"]);
      step("put back");
      git([
        "checkout",
        "--",
        "package.json",
        "package-lock.json",
        "CHANGELOG.md",
      ]);
      inDir("npm", ["ci", "--no-audit", "--no-fund"]);
      continue;
    }

    step("commit, verify and push");
    git(["add", "package.json", "package-lock.json", "CHANGELOG.md"]);
    git([
      "commit",
      "--quiet",
      "-m",
      `release: ${version} on ${engine.name}@${engine.version}`,
    ]);
    inDir("npx", ["handijit-desktop", "verify"]);
    runOrFail(
      system,
      "git",
      ["-C", dir, "push", "--quiet", "origin", "master"],
      {
        env: {
          GIT_SSH_COMMAND:
            "ssh -o ServerAliveInterval=30 -o ServerAliveCountMax=20",
        },
      }
    );

    step("release");
    inDir("npx", ["handijit-desktop", "release", "--dry-run"]);
    inDir("npx", ["handijit-desktop", "release"]);
    drafts.push(`${manifest.name} ${version}`);
  }
  system.log(
    options.dryRun
      ? "\nDry run done: nothing was committed, pushed or uploaded."
      : `\nDrafts waiting in the panel (Programlar → the program → Yayınla): ${drafts.join(", ")}` +
          "\nThen in each program: handijit-desktop publish-channel (no installed program sees it before)"
  );
};

export type { ReleaseAllOptions };
export { nextVersion, releaseAll, withEntry };
