/**
 * Where a build talks to (ELECTRON_APP section 13): read at build time, checked, and given to
 * main only (electron-vite's `define`). `local`, the default of every build but a release, runs
 * offline on a local trial licence and honours the test hooks; `production` talks to handijit
 * over https and has no test hook.
 */
type BuildTarget = {
  readonly name: "local" | "production";
  /** handijit-api's base, `/api` included. */
  readonly apiBaseUrl: string;
  /** handijit-web's origin: the desktop sign-in page. */
  readonly webUrl: string;
  /** `test`: the offline trial licence (local only); `handijit`: the subscription over handijit-api. */
  readonly license: "test" | "handijit";
  /** The test hooks (the data folder switch) are compiled in. */
  readonly testHooks: boolean;
};

/** The environment variable that picks the target. */
const BUILD_TARGET_VARIABLE = "HANDIJIT_TARGET";

const LOCAL: BuildTarget = Object.freeze({
  name: "local",
  apiBaseUrl: "http://localhost:8080/api",
  webUrl: "http://localhost:3000",
  license: "test",
  testHooks: true,
});

const PRODUCTION: BuildTarget = Object.freeze({
  name: "production",
  apiBaseUrl: "https://api.handijit.com/api",
  webUrl: "https://www.handijit.com",
  license: "handijit",
  testHooks: false,
});

/** The target of this build: `local` unless `HANDIJIT_TARGET` says `production`. */
const resolveBuildTarget = (
  env: Readonly<Record<string, string | undefined>>
): BuildTarget => {
  const name = env[BUILD_TARGET_VARIABLE]?.trim() || "local";
  if (name === "local") return LOCAL;
  if (name === "production") return PRODUCTION;
  throw new Error(
    `${BUILD_TARGET_VARIABLE} must be local or production, got ${name}`
  );
};

export type { BuildTarget };
export { BUILD_TARGET_VARIABLE, resolveBuildTarget };
