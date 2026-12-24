import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, test, vi } from "vitest";

import { verifyOnce } from "../../lib/tooling/cli/verify-stamp";
import type { RunCall } from "../helpers/fake-system";
import { fakeSystem } from "../helpers/fake-system";

const FOLDER = "/Users/a/Library/Caches/handijit/verified/ornek";
const VERIFY = "npm run lint && npm run test && npm run test:e2e";
const ENGINE = "/p/node_modules/@handijitcom/engine-x/build";
const TESTS = {
  "shell.e2e.ts › opens": 3,
  "qa.e2e.ts › QA gates": 5,
  "qa.e2e.ts › QA tours": 9,
  "undo.e2e.ts › takes back": 4,
};
type Id = keyof typeof TESTS;
const [SHELL, GATES, TOURS, UNDO] = Object.keys(TESTS) as [Id, Id, Id, Id];
const fileOf = (id: string): string => id.split(" › ")[0] as string;

/** A program's folder with a committed tree, whose Playwright passes all but `failing`. */
const program = () => {
  const failing = new Set<string>();
  const missing = new Set<string>();
  const ran: string[][] = [];
  const state = {
    isDirty: false,
    isListed: true,
    isCut: false,
    hasShell: true,
    onRun: () => undefined as void,
  };
  const fake = fakeSystem({
    env: { HOME: "/Users/a" },
    files: {
      "/p/package.json": JSON.stringify({
        name: "ornek",
        version: "1.0.0",
        scripts: {
          verify: VERIFY,
          "test:e2e": "electron-vite build && playwright test",
        },
      }),
      "/p/tsconfig.json": JSON.stringify({
        compilerOptions: { paths: { "@tests/*": ["./tests/*"], "@none": [] } },
      }),
      "/p/node_modules/.package-lock.json": JSON.stringify({
        packages: {
          "node_modules/@handijitcom/engine-x": { version: "1.0.0" },
          "node_modules/zod": { version: "4.0.0", integrity: "sha512-z" },
          "node_modules/old": { version: "1.0.0" },
          "node_modules/odd": {},
        },
      }),
      [`${ENGINE}/react.mjs`]: "screens 1",
      [`${ENGINE}/index.mjs`]: "rules 1",
      "/p/out/renderer/index.js": "built 1",
      "/p/src/main/index.ts": "main 1",
      "/p/tests/e2e/drive.ts": "export const menu = 1;",
      "/p/tests/e2e/shell.e2e.ts": "import { menu } from '@tests/e2e/drive';",
      "/p/tests/e2e/qa.e2e.ts": "test('QA gates');\ntest('QA tours');",
      "/p/tests/e2e/undo.e2e.ts": "import { menu } from '@tests/e2e/drive';",
    },
    run: (call: RunCall) => {
      const { files } = fake;
      const tracked = () =>
        [...files].filter(([path]) =>
          /^\/p\/(?:src|tests|package\.json|tsconfig)/u.test(path)
        );
      const hash = (text: string) =>
        [...text].reduce((sum, c) => (sum * 31 + c.charCodeAt(0)) >>> 0, 7);
      if (call.command === "git") {
        if (call.args[0] === "status")
          return { stdout: state.isDirty ? " M a" : "" };
        if (call.args[0] === "ls-tree")
          return {
            stdout: tracked()
              .map(
                ([path, text]) =>
                  `100644 blob ${String(hash(text))}\t${path.slice(3)}\0`
              )
              .join(""),
          };
        const tree = String(hash(JSON.stringify(tracked())));
        return {
          stdout: call.args[1] === "HEAD" ? `commit-${tree}\n` : `${tree}\n`,
        };
      }
      if (call.args[0] !== "playwright") return undefined;
      const ids = (Object.keys(TESTS) as Id[]).filter(
        (id) => state.hasShell || id !== SHELL
      );
      if (call.args.includes("--list"))
        return state.isListed
          ? {
              stdout: JSON.stringify({
                config: { rootDir: "/p/tests/e2e" },
                suites: [...new Set(ids.map(fileOf))].map((file) => ({
                  title: file,
                  specs: ids
                    .filter((id) => fileOf(id) === file)
                    .map((id) => ({
                      title: id.split(" › ")[1],
                      file,
                      line: TESTS[id],
                    })),
                })),
              }),
            }
          : { status: 1 };
      const asked = call.args.filter((arg) => arg.startsWith("tests/"));
      const chosen = ids.filter(
        (id) =>
          asked.length === 0 ||
          asked.includes(`tests/e2e/${fileOf(id)}:${String(TESTS[id])}`)
      );
      ran.push(chosen);
      state.onRun();
      const results = call.options?.env?.["HANDIJIT_VERIFY_RESULTS"];
      if (results !== undefined)
        files.set(
          results,
          `${chosen
            .filter((id) => !missing.has(id))
            .map((id) => JSON.stringify({ id, isPassed: !failing.has(id) }))
            .join("\n")}\n{"id":"half`
        );
      if (state.isCut) throw new Error("power cut");
      return { status: chosen.some((id) => failing.has(id)) ? 1 : 0 };
    },
  });
  const verify = (
    options: { reuse?: boolean; touches?: readonly string[] } = {}
  ) => {
    fake.logs.length = 0;
    verifyOnce(fake.system, { reuse: true, ...options });
  };
  const change = (path: string, text: string) =>
    void fake.files.set(path, text);
  const stamp = () =>
    [...fake.files]
      .filter(
        ([path]) =>
          path.startsWith(`${FOLDER}/`) &&
          !/\/(?:tests|snapshots)\//u.test(path)
      )
      .map(([, text]) => JSON.parse(text) as { narrowed?: string[] })
      .at(-1);
  return { ...fake, ran, failing, missing, state, verify, change, stamp };
};

describe("the e2e tests of verify", () => {
  test("should always run the short steps, and only the failed test and the always ones after a red run", () => {
    const { change, failing, files, logs, ran, runs, verify } = program();
    failing.add(TOURS);
    expect(() => verify()).toThrow(/what passed is kept/u);
    expect(ran).toEqual([[SHELL, GATES, TOURS, UNDO]]);
    expect(
      runs
        .filter(({ command }) => command !== "git")
        .map(({ command, args }) => [command, ...args.slice(0, 2)].join(" "))
    ).toEqual([
      "npx electron-vite build",
      "npx handijit-desktop check-deps",
      "npm run lint",
      "npm run test",
      "npx electron-vite build",
      "npx playwright test",
      "npx playwright test",
    ]);
    expect(
      runs.findLast(({ args }) => args[0] === "playwright")?.args.at(-1)
    ).toMatch(/^--reporter=list,\/p\/.*\/bin\/verify-reporter\.mjs$/u);

    // The fix is in the unit tests: the program and the e2e files are as they were.
    failing.clear();
    change("/p/tests/unit/a.test.ts", "fixed");
    verify();
    expect(ran.at(-1)).toEqual([SHELL, TOURS]);
    expect(logs).toContain("  e2e tests: 2 run, 2 not run again");
    expect(logs.join("\n")).toMatch(
      /not run: qa\.e2e\.ts › QA gates \(passed 1970-01-01T00:00:00\.000Z on commit-\d+; nothing it reads changed since\)/u
    );
    expect([...files.keys()].some((path) => path.includes("running"))).toBe(
      false
    );
  });

  test("should run the tests that read a changed test file", () => {
    const { change, ran, verify } = program();
    verify();
    change("/p/tests/e2e/drive.ts", "export const menu = 2;");
    verify();
    expect(ran.at(-1)).toEqual([SHELL, UNDO]);
  });

  test("should run everything when the built program or a dependency changed", () => {
    const { change, ran, verify } = program();
    verify();
    change("/p/out/renderer/index.js", "built 2");
    change("/p/src/main/index.ts", "main 2");
    verify();
    expect(ran.at(-1)).toHaveLength(4);
    change("/p/node_modules/.package-lock.json", '{"packages":{}}');
    verify();
    expect(ran.at(-1)).toHaveLength(4);
  });

  test("should narrow a drawing fix to the tests it touches, and say so in the output and the stamp", () => {
    const { change, files, logs, ran, stamp, verify } = program();
    verify();
    expect(stamp()?.narrowed).toBeUndefined();
    change(`${ENGINE}/react.mjs`, "screens 2");
    change("/p/out/renderer/index.js", "built 2");
    change("/p/tests/unit/a.test.ts", "1");
    verify({ touches: ["QA tours"] });
    expect(ran.at(-1)).toEqual([SHELL, TOURS]);
    const word = /^narrowed: --touches "QA tours" on commit-\d+$/u;
    expect(stamp()?.narrowed).toEqual([expect.stringMatching(word)]);
    expect(logs.join("\n")).toMatch(
      /not run: undo\.e2e\.ts › takes back \(passed \S+ on commit-\d+; narrowed: --touches "QA tours" on commit-\d+\)/u
    );
    expect(logs).toContainEqual(expect.stringMatching(/^ {2}! narrowed: /u));
    // The stamp's reuse repeats it.
    verify();
    expect(ran).toHaveLength(2);
    expect(logs.at(-1)).toMatch(/^ {2}! narrowed: --touches "QA tours"/u);

    // Later content on the same program: the pass still names where it ran and what carried it.
    change("/p/tests/unit/a.test.ts", "2");
    verify();
    expect(ran.at(-1)).toEqual([SHELL]);
    expect(logs.join("\n")).toMatch(
      /not run: undo\.e2e\.ts › takes back \(passed \S+ on commit-\d+; narrowed: .+; nothing it reads changed since\)/u
    );
    expect(stamp()?.narrowed).toHaveLength(1);

    // A second narrowing is added to the first.
    change(`${ENGINE}/react.mjs`, "screens 3");
    change("/p/out/renderer/index.js", "built 3");
    change("/p/tests/unit/a.test.ts", "3");
    verify({ touches: ["QA gates"] });
    expect(ran.at(-1)).toEqual([SHELL, GATES]);
    expect(stamp()?.narrowed).toHaveLength(2);
    // Three programs were seen; the first is dropped, no pass refers to it any more.
    const snapshots = [...files.keys()].filter((path) =>
      path.includes("/snapshots/")
    );
    expect(snapshots).toHaveLength(2);
  });

  test("should not take --touches when more than drawing changed, or the last program is not known", () => {
    const { change, files, logs, ran, stamp, verify } = program();
    verify();
    change(`${ENGINE}/index.mjs`, "rules 2");
    change("/p/out/renderer/index.js", "built 2");
    change("/p/tests/unit/a.test.ts", "1");
    verify({ touches: ["QA tours"] });
    expect(ran.at(-1)).toHaveLength(4);
    expect(logs).toContain(
      "  ! --touches is not taken: more than drawing changed (node_modules/@handijitcom/engine-x/build/index.mjs)"
    );
    expect(stamp()?.narrowed).toBeUndefined();

    for (let index = 0; index < 7; index += 1)
      change(`/p/src/main/m${String(index)}.ts`, "x");
    change("/p/out/renderer/index.js", "built 3");
    verify({ touches: ["QA tours"] });
    expect(logs.join("\n")).toMatch(/src\/main\/m4\.ts and 2 more\)/u);

    for (const path of [...files.keys()])
      if (path.includes("/snapshots/")) files.delete(path);
    change("/p/out/renderer/index.js", "built 4");
    change("/p/tests/unit/a.test.ts", "2");
    verify({ touches: ["QA tours"] });
    expect(ran.at(-1)).toHaveLength(4);
  });

  test("should refuse a --touches that names no test", () => {
    const { verify } = program();
    expect(() => verify({ touches: ["QA turs"] })).toThrow(
      "--touches names no e2e test: QA turs"
    );
  });

  test("should run a file whose tests lean on each other whole", () => {
    const { change, failing, ran, verify } = program();
    change("/p/tests/e2e/qa.e2e.ts", "let page;\ntest('QA gates');");
    failing.add(TOURS);
    expect(() => verify()).toThrow();
    failing.clear();
    change("/p/tests/unit/a.test.ts", "1");
    verify();
    expect(ran.at(-1)).toEqual([SHELL, GATES, TOURS]);
  });

  test("should run a test whose imports cannot be followed every time", () => {
    const { change, ran, verify } = program();
    change("/p/tests/e2e/undo.e2e.ts", "import { x } from './gone';");
    verify();
    change("/p/tests/unit/a.test.ts", "1");
    verify();
    expect(ran.at(-1)).toEqual([SHELL, UNDO]);
  });

  test("should run everything with --force, and take the pass of a test that then fails away", () => {
    const { change, failing, ran, verify } = program();
    verify();
    failing.add(GATES);
    expect(() => verify({ reuse: false })).toThrow();
    expect(ran.at(-1)).toHaveLength(4);
    failing.clear();
    change("/p/tests/unit/a.test.ts", "1");
    verify();
    expect(ran.at(-1)).toEqual([SHELL, GATES]);
  });

  test("should count what a cut run passed on the same content, and nothing of a changed one", () => {
    const { change, missing, ran, state, verify } = program();
    state.isCut = true;
    missing.add(UNDO);
    expect(() => verify()).toThrow("power cut");
    state.isCut = false;
    missing.clear();
    verify();
    expect(ran.at(-1)).toEqual([SHELL, UNDO]);

    const other = program();
    other.state.isCut = true;
    expect(() => other.verify()).toThrow("power cut");
    other.state.isCut = false;
    other.change("/p/tests/unit/a.test.ts", "1");
    other.verify();
    expect(other.ran.at(-1)).toHaveLength(4);
    change("/p/tests/unit/a.test.ts", "1");
  });

  test("should keep nothing when the tree changed while the tests ran", () => {
    const { change, ran, state, verify } = program();
    state.onRun = () => void change("/p/tests/unit/a.test.ts", "typed");
    verify();
    state.onRun = () => undefined;
    verify();
    expect(ran.at(-1)).toHaveLength(4);
  });

  test("should keep nothing when something is uncommitted after the run", () => {
    const { ran, state, verify } = program();
    state.onRun = () => void (state.isDirty = true);
    verify();
    state.onRun = () => undefined;
    state.isDirty = false;
    verify();
    expect(ran.at(-1)).toHaveLength(4);
  });

  test("should run a test whose kept pass or installed list cannot be read", () => {
    const { change, files, ran, verify } = program();
    verify();
    for (const path of files.keys())
      if (path.includes("/tests/") && path.startsWith(FOLDER))
        files.set(path, "{half");
    change("/p/tests/unit/a.test.ts", "1");
    verify();
    expect(ran.at(-1)).toHaveLength(4);
    change("/p/node_modules/.package-lock.json", "{half");
    verify();
    expect(ran.at(-1)).toHaveLength(4);
  });

  test("should run nothing but the short steps when every test kept its pass", () => {
    const { change, files, ran, state, verify } = program();
    state.hasShell = false;
    files.delete("/p/tsconfig.json");
    change("/p/tests/e2e/undo.e2e.ts", "");
    verify();
    change("/p/tests/unit/a.test.ts", "1");
    verify();
    expect(ran).toEqual([[GATES, TOURS, UNDO]]);
  });

  test("should run every test as before when Playwright does not list them", () => {
    const { logs, ran, state, verify } = program();
    state.isListed = false;
    verify();
    expect(ran).toEqual([[SHELL, GATES, TOURS, UNDO]]);
    expect(logs).toContain(
      "  every e2e test runs: Playwright did not list the tests"
    );
  });
});

describe("verify-reporter", () => {
  test("should write each finished test at once", async () => {
    const folder = mkdtempSync(join(tmpdir(), "reporter-"));
    const path = join(folder, "results.ndjson");
    vi.stubEnv("HANDIJIT_VERIFY_RESULTS", path);
    const { default: Reporter } = (await import(
      // @ts-expect-error A plain module of the command's folder.
      "../../bin/verify-reporter.mjs"
    )) as {
      default: new () => Record<string, (...args: unknown[]) => unknown>;
    };
    const reporter = new Reporter();
    const finished = { titlePath: () => ["", "", "a.e2e.ts", "dark", "opens"] };
    reporter["onTestEnd"]?.(finished, { status: "passed" });
    reporter["onTestEnd"]?.(finished, { status: "timedOut" });
    expect(readFileSync(path, "utf8")).toBe(
      '{"id":"a.e2e.ts › dark › opens","isPassed":true}\n{"id":"a.e2e.ts › dark › opens","isPassed":false}\n'
    );
    expect(reporter["printsToStdio"]?.()).toBe(false);
    rmSync(folder, { recursive: true });
  });
});
