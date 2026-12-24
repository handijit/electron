import { createHash } from "node:crypto";
import { dirname, join } from "node:path";

import { fail, runOrFail } from "./system";
import type { System } from "./system";
import {
  graveChanges,
  isOneUnit,
  listedTests,
  runsAlways,
  runtimeFiles,
  sourcesOf,
} from "./verify-impact";
import type { Contents, E2eTest, TestInputs } from "./verify-impact";

/** What is known of a test's last pass. */
type Pass = TestInputs & {
  readonly id: string;
  /** The program as it was, file by file (`snapshots/<hash>`). */
  readonly snapshot: string;
  /** Where it really ran; a later program it was carried over to is in `narrowed`. */
  readonly commit: string;
  readonly passedAt: string;
  /** Each time a person's word (`--touches`) carried the pass over to a changed program. */
  readonly narrowed?: readonly Narrowed[];
};

/** A run narrowed by a person's word: on which commit, to which tests. */
type Narrowed = {
  readonly commit: string;
  readonly touches: readonly string[];
};

const narrowedText = ({ commit, touches }: Narrowed): string =>
  `narrowed: --touches ${touches.map((name) => `"${name}"`).join(", ")} on ${commit.slice(0, 12)}`;

/** The run that is going on, so that a cut one's passes are not lost. */
type Running = {
  readonly tree: string;
  readonly tests: Readonly<Record<string, Omit<Pass, "id" | "passedAt">>>;
};

/** What a verification runs on, as `verifiedState` answers it. */
type VerifiedContent = {
  readonly key: string;
  readonly commit: string;
  /** The dependencies, the tools and the machine. */
  readonly environment: string;
};

const sha256 = (value: unknown): string =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");

const parsed = <Value>(system: System, path: string): Value | undefined => {
  try {
    return JSON.parse(system.readText(path)) as Value;
  } catch {
    return undefined;
  }
};

/** The committed files with git's hash of each. */
const committed = (system: System): Contents =>
  Object.fromEntries(
    runOrFail(system, "git", ["ls-tree", "-r", "-z", "HEAD"], { quiet: true })
      .stdout.split("\0")
      .flatMap((line) => {
        const [about, path] = line.split("\t");
        return path === undefined
          ? []
          : [[path, (about as string).split(" ")[2] as string]];
      })
  );

/** Every program resolves "@tests/…" and "@shared/…" by its root tsconfig's `paths`. */
const aliasesOf = (system: System): Readonly<Record<string, string>> => {
  const paths =
    parsed<{ compilerOptions?: { paths?: Record<string, string[]> } }>(
      system,
      join(system.cwd, "tsconfig.json")
    )?.compilerOptions?.paths ?? {};
  return Object.fromEntries(
    Object.entries(paths).map(([alias, [target = ""]]) => [
      alias.replace(/\*$/u, ""),
      target.replace(/^\.\//u, "").replace(/\*$/u, ""),
    ])
  );
};

type InstalledPackage = {
  readonly version?: string;
  readonly integrity?: string;
};

/** The program file by file: its sources and, of a Han Dijit package, every file it installed. */
const snapshotOf = (
  system: System,
  contents: Contents,
  environment: string
): Contents => {
  const installed =
    parsed<{ packages?: Record<string, InstalledPackage> }>(
      system,
      join(system.cwd, "node_modules", ".package-lock.json")
    )?.packages ?? {};
  // The version and the ranges change with every release; the installed files stand for them.
  const manifest = Object.entries(
    JSON.parse(system.readText(join(system.cwd, "package.json"))) as Record<
      string,
      unknown
    >
  ).filter(
    ([field]) => !["version", "dependencies", "devDependencies"].includes(field)
  );
  const packages = Object.entries(installed).flatMap(([path, about]) =>
    /^node_modules\/@handijitcom\/[^/]+$/u.test(path)
      ? Object.entries(system.hashFiles(join(system.cwd, path))).map(
          ([file, hash]) => [`${path}/${file}`, hash]
        )
      : [[path, about.integrity ?? about.version ?? ""]]
  );
  // Without the installed packages' list nothing can be compared: the whole stands for them.
  if (packages.length === 0) packages.push(["node_modules", environment]);
  return {
    ...Object.fromEntries(
      [
        ...Object.entries(runtimeFiles(contents)),
        ...Object.entries(contents).filter(([path]) => path.startsWith("src/")),
      ].filter(([path]) => path !== "package-lock.json")
    ),
    ...Object.fromEntries(packages),
    "package.json": sha256(manifest),
    node: `${system.nodeVersion} ${system.platform}-${system.arch}`,
  };
};

const lastPassPath = (folder: string, id: string): string =>
  join(folder, "tests", `${sha256(id)}.json`);

/** Records what passed in the run written at `folder`; a tree that changed meanwhile records nothing. */
const keepPasses = (system: System, folder: string, tree: string): void => {
  const running = parsed<Running>(system, join(folder, "running.json"));
  const results = join(folder, "results.ndjson");
  if (running === undefined || !system.exists(results)) return;
  const isPassed = new Map<string, boolean>();
  for (const line of system.readText(results).split("\n")) {
    // The last line of a cut run may be half a line.
    try {
      const result = JSON.parse(line) as { id: string; isPassed: boolean };
      isPassed.set(
        result.id,
        result.isPassed && isPassed.get(result.id) !== false
      );
    } catch {
      continue;
    }
  }
  // A test that failed has no pass, whatever it passed on before.
  for (const [id, passed] of isPassed)
    if (!passed) system.remove(lastPassPath(folder, id));
  if (running.tree === tree)
    for (const [id, about] of Object.entries(running.tests))
      if (isPassed.get(id) === true)
        system.writeText(
          lastPassPath(folder, id),
          `${JSON.stringify({
            id,
            ...about,
            passedAt: new Date(system.now()).toISOString(),
          } satisfies Pass)}\n`
        );
  system.remove(join(folder, "running.json"));
  system.remove(results);
};

/** In one order, whatever order the files were read in. */
const linesOf = (contents: Contents): readonly string[] =>
  Object.entries(contents)
    .map(([path, hash]) => `${path}\t${hash}`)
    .toSorted();

/** Snapshots no pass refers to any more. */
const dropOldSnapshots = (
  system: System,
  folder: string,
  current: string
): void => {
  const used = new Set([
    `${current}.json`,
    ...system
      .list(join(folder, "tests"))
      .map(
        (file) =>
          `${parsed<Pass>(system, join(folder, "tests", file))?.snapshot ?? ""}.json`
      ),
  ]);
  for (const file of system.list(join(folder, "snapshots")))
    if (!used.has(file)) system.remove(join(folder, "snapshots", file));
};

const sayWhole = (system: System, reason: string): undefined => {
  system.log(`  every e2e test runs: ${reason}`);
  return undefined;
};

type Plan = {
  readonly run: readonly E2eTest[];
  readonly skipped: readonly { readonly test: E2eTest; readonly why: string }[];
  readonly inputs: Running["tests"];
  readonly narrowed: readonly string[];
};

const plan = (
  system: System,
  {
    folder,
    state,
    reuse,
    touches,
  }: {
    readonly folder: string;
    readonly state: VerifiedContent;
    readonly reuse: boolean;
    readonly touches: readonly string[];
  }
): Plan | undefined => {
  const { cwd } = system;
  const listed = system.run(
    "npx",
    ["playwright", "test", "--list", "--reporter=json"],
    { quiet: true }
  );
  const tests =
    listed.status === 0 ? listedTests(listed.stdout, cwd) : undefined;
  if (tests === undefined)
    return sayWhole(system, "Playwright did not list the tests");
  for (const name of touches)
    if (!tests.some(({ id }) => id.includes(name)))
      fail(`--touches names no e2e test: ${name}`);

  const contents = committed(system);
  const program = sha256([
    state.environment,
    system.hashFiles(join(cwd, "out")),
    linesOf(runtimeFiles(contents)),
  ]);
  const files = snapshotOf(system, contents, state.environment);
  const snapshot = sha256(linesOf(files));
  const aliases = aliasesOf(system);
  const readText = (path: string): string => system.readText(join(cwd, path));
  const sources = new Map(
    [...new Set(tests.map(({ file }) => file))].map((file) => {
      const own = sourcesOf(file, { contents, aliases, readText });
      return [
        file,
        own === undefined
          ? undefined
          : sha256(own.map((path) => [path, contents[path]])),
      ];
    })
  );

  const narrowed = new Map<string, Narrowed>();
  const refused = new Map<string, readonly string[]>();
  /** Why the test need not run; undefined: it runs. */
  const reasonOf = (test: E2eTest): string | undefined => {
    const own = sources.get(test.file);
    if (!reuse || own === undefined || runsAlways(test.file)) return undefined;
    const last = parsed<Pass>(system, lastPassPath(folder, test.id));
    if (last?.sources !== own) return undefined;
    const passed = [
      `passed ${last.passedAt} on ${last.commit.slice(0, 12)}`,
      ...(last.narrowed ?? []).map(narrowedText),
    ].join("; ");
    if (touches.some((name) => test.id.includes(name))) return undefined;
    if (last.program === program) {
      for (const each of last.narrowed ?? [])
        narrowed.set(narrowedText(each), each);
      return `${passed}; nothing it reads changed since`;
    }
    if (touches.length === 0) return undefined;
    const before = parsed<Contents>(
      system,
      join(folder, "snapshots", `${last.snapshot}.json`)
    );
    if (before === undefined) return undefined;
    const grave = graveChanges(before, files);
    if (grave.length > 0) {
      refused.set(grave.join(", "), grave);
      return undefined;
    }
    // The word given counts for this program from now on, not for this one run.
    const word: Narrowed = { commit: state.commit, touches };
    system.writeText(
      lastPassPath(folder, test.id),
      `${JSON.stringify({
        ...last,
        program,
        snapshot,
        narrowed: [...(last.narrowed ?? []), word],
      } satisfies Pass)}\n`
    );
    for (const each of [...(last.narrowed ?? []), word])
      narrowed.set(narrowedText(each), each);
    return `${passed}; ${narrowedText(word)}`;
  };
  const reasons = new Map(tests.map((test) => [test.id, reasonOf(test)]));
  for (const grave of refused.values())
    system.log(
      `  ! --touches is not taken: more than drawing changed (${grave.slice(0, 5).join(", ")}${grave.length > 5 ? ` and ${String(grave.length - 5)} more` : ""})`
    );
  // A file whose tests lean on each other runs whole when one of them runs.
  for (const file of sources.keys()) {
    const own = tests.filter((test) => test.file === file);
    if (
      own.some(({ id }) => reasons.get(id) === undefined) &&
      isOneUnit(readText(file))
    )
      for (const { id } of own) reasons.set(id, undefined);
  }

  system.writeText(
    join(folder, "snapshots", `${snapshot}.json`),
    JSON.stringify(files)
  );
  if (system.exists(join(folder, "tests")))
    dropOldSnapshots(system, folder, snapshot);
  const run = tests.filter(({ id }) => reasons.get(id) === undefined);
  return {
    run,
    narrowed: [...narrowed.keys()],
    skipped: tests.flatMap((test) => {
      const why = reasons.get(test.id);
      return why === undefined ? [] : [{ test, why }];
    }),
    inputs: Object.fromEntries(
      run.flatMap(({ file, id }) => {
        const own = sources.get(file);
        return own === undefined
          ? []
          : [[id, { sources: own, program, snapshot, commit: state.commit }]];
      })
    ),
  };
};

/**
 * The e2e tests of a program (2.8), each once per what it reads: a test that passed runs again
 * only when its own files or the program changed. A changed program is one whole, so every test
 * runs again, unless a person says what the change touches (`touches`) and nothing but drawing
 * changed. The tests of the backup, the opening, the license, money and stock always run; a
 * skipped test is named with the commit it really ran on. A red run keeps what passed. Answers the
 * narrowings the result rests on, for the stamp.
 */
const verifyE2e = (
  system: System,
  options: {
    readonly folder: string;
    readonly state: VerifiedContent;
    readonly reuse: boolean;
    readonly touches: readonly string[];
    /** The state now: a tree that changed while the tests ran keeps nothing. */
    readonly keyNow: () => string | undefined;
  }
): readonly string[] => {
  const { folder, keyNow, state } = options;
  // A run cut by the power or by hand: what it passed on this very tree counts.
  keepPasses(system, folder, state.key);
  const planned = plan(system, options);
  if (planned === undefined) {
    runOrFail(system, "npx", ["playwright", "test"]);
    return [];
  }
  const { inputs, narrowed, run, skipped } = planned;
  system.log(
    `  e2e tests: ${String(run.length)} run, ${String(skipped.length)} not run again`
  );
  for (const { test, why } of skipped)
    system.log(`    not run: ${test.id} (${why})`);
  for (const each of narrowed) system.log(`  ! ${each}`);
  if (run.length === 0) return narrowed;
  const results = join(folder, "results.ndjson");
  system.writeText(results, "");
  system.writeText(
    join(folder, "running.json"),
    JSON.stringify({ tree: state.key, tests: inputs } satisfies Running)
  );
  const reporter = join(
    dirname(system.resolve("@handijitcom/electron/package.json")),
    "bin",
    "verify-reporter.mjs"
  );
  const finished = system.run(
    "npx",
    [
      "playwright",
      "test",
      ...(skipped.length === 0
        ? []
        : run.map(({ file, line }) => `${file}:${String(line)}`)),
      `--reporter=list,${reporter}`,
    ],
    { env: { HANDIJIT_VERIFY_RESULTS: results } }
  );
  keepPasses(system, folder, keyNow() ?? "");
  if (finished.status !== 0)
    fail(
      "e2e tests failed: what passed is kept, the next verify runs the rest and what the fix touches"
    );
  return narrowed;
};

export type { VerifiedContent };
export { verifyE2e };
