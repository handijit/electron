import { basename, dirname, join, relative } from "node:path";

import MOCK_KEYCHAIN_SWITCH from "../../shared/mock-keychain-switch.constants";
import QUIET_SWITCH from "../../shared/quiet-switch.constants";
import TEST_DATA_SWITCH from "../../shared/test-data-switch.constants";
import { readProgram } from "../program";
import { fail } from "./system";
import type { DevtoolsSend, System } from "./system";

/** Options of the smoke test. */
type SmokeOptions = {
  /** The packaged program's executable; none: the built `out/` under the installed Electron. */
  readonly app?: string;
  /** How long the program has to draw its first screen. Default 60 s. */
  readonly timeoutMs?: number;
  /** The page's width. Default 1440 (a narrow window folds the side bar). */
  readonly width?: number;
  /**
   * Run a copy of the packaged program outside the project (default with `app`). An installed
   * program is already outside it (`install-test`).
   */
  readonly isolate?: boolean;
  /**
   * A production build: no license is activated on the fresh data folder, so the first screen is
   * the activation and the test waits for `handijitProgram.smoke.activation` instead of `expect`.
   */
  readonly activation?: boolean;
};

type PageTarget = {
  readonly type: string;
  readonly url: string;
  readonly webSocketDebuggerUrl: string;
};

type PageState = {
  readonly title: string;
  readonly text: string;
  readonly bridge: readonly string[];
  readonly node: boolean;
};

const STATE_EXPRESSION = `({ title: document.title, text: document.body.innerText,
  bridge: Object.keys(window.desktop ?? {}),
  node: typeof require !== 'undefined' || typeof process !== 'undefined' })`;

const clickExpression = (label: string): string =>
  `[...document.querySelectorAll('button')].find(button => button.textContent.trim() === ${JSON.stringify(label)})?.click()`;

const findPage = async (
  system: System,
  port: number,
  deadline: number
): Promise<PageTarget | null> => {
  while (system.now() < deadline) {
    try {
      // Each ask is bounded: a main process held by a modal error box accepts the connection and
      // never answers, which hung the smoke test until the job's own time limit.
      const response = await system.fetch(
        `http://127.0.0.1:${port}/json/list`,
        {
          signal: AbortSignal.timeout(2000),
        }
      );
      const targets = (await response.json()) as PageTarget[];
      const page = targets.find(
        (target) => target.type === "page" && target.url.startsWith("app://")
      );
      if (page !== undefined) return page;
    } catch {
      // Not listening yet.
    }
    await system.sleep(250);
  }
  return null;
};

const readState = async (send: DevtoolsSend): Promise<PageState | null> => {
  const answer = (await send("Runtime.evaluate", {
    returnByValue: true,
    expression: STATE_EXPRESSION,
  })) as { result?: { value?: PageState } } | undefined;
  return answer?.result?.value ?? null;
};

/**
 * The packaged program's smoke test (ELECTRON_APP section 16): the fuses close Playwright's
 * `--inspect` road, so the program starts with `--remote-debugging-port` (a Chromium switch the
 * fuses leave open) and its page is read over CDP. It waits until the first screen shows every
 * text of `handijitProgram.smoke.expect` (pressing `smoke.dismiss` buttons on the way, a
 * first-run step), then checks that the page cannot reach Node and that the bridge is
 * `invoke`/`on` only. The data goes under a temporary folder (`--handijit-app-data`, a local
 * build's test hook, and `--user-data-dir`, which a production build honours too), never the
 * user's. The secrets stay in the process's memory (`--use-mock-keychain`, `createSecretStore`)
 * and, on Linux, Chromium's own store is the basic one: the user's login keychain, credential
 * vault or keyring is neither read nor written.
 */
/**
 * The packaged program's folder: its `.app` bundle on macOS, the executable's folder elsewhere.
 * The smoke test runs a copy of it outside the project: from inside, Node's resolution climbs
 * past the package into the project's own `node_modules` and finds a module the package lacks
 * (a peer electron-builder left out), which an installed program never can.
 */
const bundleOf = (app: string): string => {
  const marker = app.lastIndexOf(".app/");
  return marker === -1 ? dirname(app) : app.slice(0, marker + ".app".length);
};

/**
 * What keeps a smoke run off the user's machine: the key store mocked, the data under the
 * temporary folder, the windows unseen and without the focus (a program of an earlier version ignores
 * that switch). Every launch of a program by the smoke test carries all of them.
 */
const smokeIsolationArgs = (appData: string): readonly string[] => [
  `--${QUIET_SWITCH}`,
  `--${MOCK_KEYCHAIN_SWITCH}`,
  "--password-store=basic",
  `--${TEST_DATA_SWITCH}=${appData}`,
  `--user-data-dir=${join(appData, "user-data")}`,
];

const smoke = async (system: System, options: SmokeOptions): Promise<void> => {
  const program = readProgram(
    JSON.parse(system.readText(join(system.cwd, "package.json"))) as never
  );
  const expected =
    options.activation === true
      ? program.smoke.activation
      : program.smoke.expect;
  if (expected.length === 0)
    fail(
      options.activation === true
        ? "package.json handijitProgram.smoke.activation names no text of a production build's first screen (the license's activation)"
        : "package.json handijitProgram.smoke.expect names no text of the first screen"
    );
  const port = 9300 + Math.floor(Math.random() * 500);
  const appData = system.tempDir(`${program.slug}-smoke-`);
  let isolated: string | null = null;
  let command = system.load("electron") as string;
  if (options.app !== undefined && options.isolate === false) {
    command = options.app;
  } else if (options.app !== undefined) {
    const bundle = bundleOf(options.app);
    isolated = system.tempDir(`${program.slug}-package-`);
    const copy = join(isolated, basename(bundle));
    system.copy(bundle, copy);
    command = join(copy, relative(bundle, options.app));
  }
  const child = system.launch(command, [
    ...(options.app === undefined ? [system.cwd] : []),
    `--remote-debugging-port=${port}`,
    ...smokeIsolationArgs(appData),
  ]);
  let isPassed = false;
  try {
    const deadline = system.now() + (options.timeoutMs ?? 60_000);
    const page = await findPage(system, port, deadline);
    if (page === null) fail("no window of the program appeared");
    const send = await system.devtools(
      (page as PageTarget).webSocketDebuggerUrl
    );
    await send("Emulation.setDeviceMetricsOverride", {
      width: options.width ?? 1440,
      height: 900,
      deviceScaleFactor: 1,
      mobile: false,
    });
    let state: PageState | null = null;
    const isDrawn = (): boolean =>
      state !== null && expected.every((text) => state?.text.includes(text));
    while (system.now() < deadline) {
      state = await readState(send);
      if (isDrawn()) break;
      for (const label of program.smoke.dismiss)
        if (state?.text.includes(label))
          await send("Runtime.evaluate", {
            expression: clickExpression(label),
          });
      await system.sleep(250);
    }
    const drawn = state as PageState | null;
    if (drawn === null || !isDrawn())
      fail(
        `the first screen was not drawn; the page shows: ${JSON.stringify(drawn?.text.slice(0, 600) ?? null)}`
      );
    const { title, node, bridge } = drawn as PageState;
    if (node) fail("the page can reach Node (require/process)");
    if (bridge.join(",") !== "invoke,on")
      fail(`unexpected bridge: ${bridge.join(",")}`);
    system.log(
      `smoke: "${title}" drew its first screen; the bridge is invoke/on; no Node in the page${isolated === null ? "" : "; run from a copy outside the project"}`
    );
    isPassed = true;
  } finally {
    // 1.12.1: the copy is removed only after the program has exited. Removed under
    // a running program, its next helper process (a print preview's frame) had no executable and
    // the program quit at once.
    const hasExited = await child.stop();
    if (hasExited) {
      // Windows may hold a file of the closed program for a moment.
      await system.sleep(1000);
      system.remove(appData);
      if (isolated !== null) system.remove(isolated);
    }
    // A failure of the test itself stays the reported one.
    if (!hasExited && isPassed)
      fail(
        "the program did not quit after the smoke test; its temporary copy was kept (end it by hand)"
      );
  }
};

export type { SmokeOptions };
export { smoke };
