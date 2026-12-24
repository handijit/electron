import { posix } from "node:path";

/** What each file holds: the hash of its content, by its path from the program's folder. */
type Contents = Readonly<Record<string, string>>;

/** One e2e test as Playwright lists it. */
type E2eTest = {
  /** Its file, its describes and its title: "backup.e2e.ts › should …". */
  readonly id: string;
  /** From the program's folder. */
  readonly file: string;
  readonly line: number;
};

/** What a passed test ran on. */
type TestInputs = {
  /** The test's own side: its file, what that imports and the files it names. */
  readonly sources: string;
  /** The program's side: the built program, its dependencies, the tools and the machine. */
  readonly program: string;
};

type ListedSuite = {
  readonly title: string;
  readonly file?: string;
  readonly specs?: readonly {
    readonly title: string;
    readonly file: string;
    readonly line: number;
  }[];
  readonly suites?: readonly ListedSuite[];
};

/** The tests of `playwright test --list --reporter=json`; undefined when the answer is not one. */
const listedTests = (
  text: string,
  root: string
): readonly E2eTest[] | undefined => {
  try {
    const { config, suites, errors } = JSON.parse(text) as {
      config: { rootDir: string };
      suites: readonly ListedSuite[];
      errors?: readonly unknown[];
    };
    if ((errors ?? []).length > 0) return undefined;
    const folder = posix.relative(root, config.rootDir);
    const walk = (
      suite: ListedSuite,
      above: readonly string[]
    ): readonly E2eTest[] => {
      const path = [...above, suite.title];
      return [
        ...(suite.specs ?? []).map(({ file, line, title }) => ({
          id: [...path, title].join(" › "),
          file: posix.join(folder, file),
          line,
        })),
        ...(suite.suites ?? []).flatMap((inner) => walk(inner, path)),
      ];
    };
    const tests = suites.flatMap((suite) => walk(suite, []));
    return tests.length > 0 ? tests : undefined;
  } catch {
    return undefined;
  }
};

const EXTENSIONS = ["", ".ts", ".tsx", ".mts", ".js", ".mjs", ".cjs", ".json"];
const SPECIFIER =
  /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)(["'])([^"'\n]+)\1/gu;
const NAMED_PATH = /(["'`])(\.{1,2}\/[^"'`\n$]*|\.\.)\1/gu;

/**
 * The files a test's own side is made of: its file and everything it imports from the program's
 * folder, with the files and folders it names by a relative path. Undefined when an import cannot
 * be followed: nothing is known of such a test.
 */
const sourcesOf = (
  file: string,
  {
    contents,
    aliases,
    readText,
  }: {
    readonly contents: Contents;
    /** tsconfig's `paths`: "@tests/" → "tests/". */
    readonly aliases: Readonly<Record<string, string>>;
    readonly readText: (path: string) => string;
  }
): readonly string[] | undefined => {
  const seen = new Set<string>();
  const waiting = [file];
  const paths = Object.keys(contents);
  for (let path = waiting.pop(); path !== undefined; path = waiting.pop()) {
    if (seen.has(path)) continue;
    seen.add(path);
    if (!/\.[cm]?[jt]sx?$/u.test(path)) continue;
    const text = readText(path);
    const at = (name: string): string =>
      posix.normalize(posix.join(posix.dirname(path), name));
    const imported = new Set<string>();
    for (const [, , name = ""] of text.matchAll(SPECIFIER)) {
      const alias = Object.keys(aliases).find((start) =>
        name.startsWith(start)
      );
      if (!name.startsWith(".") && alias === undefined) continue;
      imported.add(name);
      const target =
        alias === undefined
          ? at(name)
          : posix.join(aliases[alias] as string, name.slice(alias.length));
      const found = [
        ...EXTENSIONS.map((extension) => target + extension),
        `${target}/index.ts`,
        `${target}/index.tsx`,
      ].find((candidate) => candidate in contents);
      if (found === undefined) return undefined;
      waiting.push(found);
    }
    // A fixture read by its path. The program's own folder is the program's side; what is not
    // committed (a report's folder) is written by the test.
    for (const [, , name = ""] of text.matchAll(NAMED_PATH)) {
      if (imported.has(name)) continue;
      const target = at(name).replace(/\/$/u, "");
      if (target === ".") continue;
      waiting.push(
        ...paths.filter(
          (known) => known === target || known.startsWith(`${target}/`)
        )
      );
    }
  }
  return [...seen].toSorted();
};

/** Tests that hand something on to the next one of their file run together. */
const isOneUnit = (text: string): boolean =>
  /\bdescribe\.serial\b|\bmode\s*:\s*["']serial["']|\b(?:before|after)All\s*\(|^(?:let|var)\s/mu.test(
    text
  );

/**
 * Run at every verification, whatever changed (AGENT_GUIDE section 7): the opening, the license,
 * the backup's way back, money, VAT and stock.
 */
const ALWAYS =
  /(?:^|[-.])(?:backup|restore|shell|startup|license|old-data|money|cash|closing|dayend|vat|stock)(?=[-.])/u;
const runsAlways = (file: string): boolean => ALWAYS.test(posix.basename(file));

/** Files of the program's folder that no run of the program reads. */
const NOT_RUN =
  /^(?:src|tests)\/|\.md$|^\.husky\/|^\.(?:git|prettier)ignore$|^(?:eslint\.config|\.dependency-cruiser|vitest\.config)\.[cm]?[jt]s$/u;
/** The committed files beside the sources that a run may read: all but the ones known not to be. */
const runtimeFiles = (contents: Contents): Contents =>
  Object.fromEntries(
    Object.entries(contents).filter(([path]) => !NOT_RUN.test(path))
  );

/** A file that only draws: a package's page entry and stylesheets, the program's own page. */
const DRAWS =
  /^node_modules\/@handijitcom\/(?:ui\/|[^/]+\/(?:build\/(?:program-)?react\.[cm]?js$|.*\.css$))|^src\/renderer\//u;
/** What a package ships and no run reads. */
const SILENT =
  /^node_modules\/@handijitcom\/.*(?:\.d\.[cm]?ts|\.map|\.md|\/package\.json|\/LICENSE)$/u;
/** Money, stock, records and backups, wherever they stand. */
const GRAVE =
  /money|price|cash|payment|ledger|invoice|vat|kdv|tax|stock|stok|record|import|backup|restore|erase|yedek|license/iu;

/**
 * The changed files a person's word cannot vouch for: anything but a drawing, and a drawing named
 * after money, stock, records or backups.
 */
const graveChanges = (before: Contents, after: Contents): readonly string[] =>
  [...new Set([...Object.keys(before), ...Object.keys(after)])]
    .filter((path) => before[path] !== after[path])
    .filter((path) => !SILENT.test(path))
    .filter(
      (path) =>
        !DRAWS.test(path) ||
        (path.startsWith("src/") && GRAVE.test(posix.basename(path)))
    )
    .toSorted();

export type { Contents, E2eTest, TestInputs };
export {
  graveChanges,
  isOneUnit,
  listedTests,
  runsAlways,
  runtimeFiles,
  sourcesOf,
};
