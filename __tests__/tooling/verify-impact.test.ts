import { describe, expect, test } from "vitest";

import {
  graveChanges,
  isOneUnit,
  listedTests,
  runsAlways,
  runtimeFiles,
  sourcesOf,
} from "../../lib/tooling/cli/verify-impact";

const list = (extra: object = {}): string =>
  JSON.stringify({
    config: { rootDir: "/p/tests/e2e" },
    suites: [
      {
        title: "qa.e2e.ts",
        specs: [{ title: "QA gates", file: "qa.e2e.ts", line: 7 }],
        suites: [
          {
            title: "dark",
            specs: [{ title: "QA tour", file: "qa.e2e.ts", line: 9 }],
          },
        ],
      },
      { title: "empty.e2e.ts" },
    ],
    ...extra,
  });

describe("listedTests", () => {
  test("should name each test by its file, its describes and its title", () => {
    expect(listedTests(list(), "/p")).toEqual([
      { id: "qa.e2e.ts › QA gates", file: "tests/e2e/qa.e2e.ts", line: 7 },
      {
        id: "qa.e2e.ts › dark › QA tour",
        file: "tests/e2e/qa.e2e.ts",
        line: 9,
      },
    ]);
  });

  test("should answer nothing for a list with an error, an empty one or another text", () => {
    expect(listedTests(list({ errors: [{}] }), "/p")).toBeUndefined();
    expect(listedTests(list({ suites: [] }), "/p")).toBeUndefined();
    expect(listedTests("not json", "/p")).toBeUndefined();
  });
});

describe("sourcesOf", () => {
  const FILES: Record<string, string> = {
    "tests/e2e/a.e2e.ts": `
      import { test } from '@playwright/test';
      import { menu } from '@tests/e2e/drive';
      import { x } from './screens';
      const root = join(import.meta.dirname, '../..');
      const fixture = join(import.meta.dirname, '../files');
      const report = '../../qa-report/a';`,
    "tests/e2e/drive.ts": `import { PROGRAM } from "@shared/program";\nimport { menu } from './drive';`,
    "tests/e2e/screens/index.ts": "",
    "tests/files/people.csv": "a;b",
    "tests/e2e/b.e2e.ts": "",
    "tests/e2e/lost.e2e.ts": "import { x } from './gone';",
    "src/shared/program.ts": "",
  };
  const read = (file: string) =>
    sourcesOf(file, {
      contents: Object.fromEntries(Object.keys(FILES).map((p) => [p, "h"])),
      aliases: { "@tests/": "tests/", "@shared/": "src/shared/" },
      readText: (path) => FILES[path] as string,
    });

  test("should follow imports and named files, and leave the program's folder and reports out", () => {
    expect(read("tests/e2e/a.e2e.ts")).toEqual([
      "src/shared/program.ts",
      "tests/e2e/a.e2e.ts",
      "tests/e2e/drive.ts",
      "tests/e2e/screens/index.ts",
      "tests/files/people.csv",
    ]);
  });

  test("should know nothing of a test whose import cannot be followed", () => {
    expect(read("tests/e2e/lost.e2e.ts")).toBeUndefined();
  });
});

describe("what runs", () => {
  test("should keep tests that lean on each other together", () => {
    expect(isOneUnit("test.describe.serial('a', () => {})")).toBe(true);
    expect(isOneUnit("test.describe.configure({ mode: 'serial' });")).toBe(
      true
    );
    expect(isOneUnit("test.beforeAll(async () => {})")).toBe(true);
    expect(isOneUnit("const a = 1;\nlet page;\n")).toBe(true);
    expect(isOneUnit("test('a', () => {\n  let page;\n});")).toBe(false);
  });

  test.each([
    ["tests/e2e/backup.e2e.ts", true],
    ["tests/e2e/shell.e2e.ts", true],
    ["tests/e2e/cash-close.e2e.ts", true],
    ["tests/e2e/money.e2e.ts", true],
    ["tests/e2e/qa.e2e.ts", false],
    ["tests/e2e/long-lists.e2e.ts", false],
  ])("should decide whether %s always runs", (file, always) => {
    expect(runsAlways(file)).toBe(always);
  });

  test("should count every committed file but the ones no run reads", () => {
    expect(
      Object.keys(
        runtimeFiles({
          "src/main/index.ts": "a",
          "tests/unit/a.test.ts": "a",
          "CHANGELOG.md": "a",
          ".husky/pre-push": "a",
          "eslint.config.mjs": "a",
          "playwright.config.ts": "a",
          "build/icon.png": "a",
        })
      )
    ).toEqual(["playwright.config.ts", "build/icon.png"]);
  });
});

describe("graveChanges", () => {
  const PACKAGE = "node_modules/@handijitcom";
  test.each([
    [`${PACKAGE}/engine-sales-crm/build/react.mjs`, false],
    [`${PACKAGE}/app-kit/build/program-react.cjs`, false],
    [`${PACKAGE}/app-kit/build/styles.css`, false],
    [`${PACKAGE}/ui/build/components/Toast/index.js`, false],
    [`${PACKAGE}/engine-sales-crm/build/sqlite.d.ts`, false],
    [`${PACKAGE}/engine-sales-crm/package.json`, false],
    ["src/renderer/src/App.tsx", false],
    ["src/renderer/src/PaymentPanel.tsx", true],
    ["src/main/index.ts", true],
    [`${PACKAGE}/engine-sales-crm/build/index.mjs`, true],
    [`${PACKAGE}/app-kit/build/records.mjs`, true],
    [`${PACKAGE}/qa/build/index.mjs`, true],
    ["node_modules/zod", true],
  ])("should weigh a change of %s", (path, isGrave) => {
    const expected = isGrave ? [path] : [];
    expect(graveChanges({ [path]: "a" }, { [path]: "b" })).toEqual(expected);
    expect(graveChanges({}, { [path]: "b" })).toEqual(expected);
    expect(graveChanges({ [path]: "a" }, { [path]: "a" })).toEqual([]);
  });
});
