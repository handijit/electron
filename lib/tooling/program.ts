/** A program's identity as its package.json carries it (the one place it is written). */
type ProgramPackage = {
  readonly name?: unknown;
  readonly productName?: unknown;
  readonly version?: unknown;
  readonly handijitProgram?: unknown;
};

/** What the smoke test waits for on the program's first screen. */
type SmokeSettings = {
  /** Texts the first screen shows once it is drawn; all of them must appear. */
  readonly expect: readonly string[];
  /** Buttons pressed when they show up on the way (a first-run step to skip). */
  readonly dismiss: readonly string[];
  /**
   * Texts of a production build's first screen on a fresh computer, the license's activation
   * (the release's packaged smoke test, `smoke --activation`): all of them must appear.
   */
  readonly activation: readonly string[];
};

/** A program of Han Dijit as the build, the release and the tests read it. */
type Program = {
  /** The slug (`oto-servis`, program-docs ORTAK.md §15): package name, download folder, licence product, logo. */
  readonly slug: string;
  /** The ASCII name of the bundle, the executable and the data folder. */
  readonly productName: string;
  /**
   * 2.4: the name people see, with its Turkish letters (`handijitProgram.displayName`; default
   * `productName`): Finder, the Start menu's shortcut and Windows' list of programs.
   */
  readonly displayName: string;
  /** The version of package.json. */
  readonly version: string;
  /** `com.handijit.<slug>`: never changes after the first release. */
  readonly appId: string;
  /** The smoke test's expectations (`handijitProgram.smoke`). */
  readonly smoke: SmokeSettings;
};

const SLUG = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const ASCII = /^[\x20-\x7e]+$/;

const strings = (value: unknown, field: string): readonly string[] => {
  if (value === undefined) return [];
  if (
    !Array.isArray(value) ||
    value.some((item) => typeof item !== "string" || item === "")
  )
    throw new Error(`handijitProgram.smoke.${field} must be a list of texts`);
  return value as string[];
};

/**
 * Reads a program's identity from its package.json: the slug is the package name, the
 * product name must be ASCII (a non-ASCII bundle name dies before `ready` on macOS, ELECTRON_APP
 * section 12) and the app id follows the slug. Throws on anything else, so a build never ships a
 * half-named program.
 */
const readProgram = (pkg: ProgramPackage): Program => {
  const { name, productName, version } = pkg;
  if (typeof name !== "string" || !SLUG.test(name))
    throw new Error(
      `package.json name must be the program's slug (lower case, digits, dashes), got ${String(name)}`
    );
  if (typeof productName !== "string" || !ASCII.test(productName))
    throw new Error(
      `package.json productName must be ASCII, got ${String(productName)}`
    );
  if (typeof version !== "string" || version === "")
    throw new Error("package.json has no version");
  const program =
    typeof pkg.handijitProgram === "object" && pkg.handijitProgram !== null
      ? (pkg.handijitProgram as { displayName?: unknown; smoke?: unknown })
      : {};
  const { displayName = productName } = program;
  // The Windows shortcut is a file of this name.
  if (typeof displayName !== "string" || !/^[^<>:"/\\|?*]+$/.test(displayName))
    throw new Error(
      `handijitProgram.displayName must be a name without \\ / : * ? " < > |, got ${String(displayName)}`
    );
  const smoke =
    typeof program.smoke === "object" && program.smoke !== null
      ? (program.smoke as {
          expect?: unknown;
          dismiss?: unknown;
          activation?: unknown;
        })
      : {};
  return {
    slug: name,
    productName,
    displayName,
    version,
    appId: `com.handijit.${name}`,
    smoke: {
      expect: strings(smoke.expect, "expect"),
      dismiss: strings(smoke.dismiss, "dismiss"),
      activation: strings(smoke.activation, "activation"),
    },
  };
};

export type { Program, ProgramPackage, SmokeSettings };
export { readProgram };
