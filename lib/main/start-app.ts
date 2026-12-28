import { resolve } from "node:path";

import { app, BrowserWindow, Menu, powerMonitor, session } from "electron";
import { z } from "zod";

import type { Contract, ThemePreference } from "../types";
import { DOCUMENT_SCHEME } from "../shared/document-url.constants";
import { DEFAULT_THEME_PREFERENCE } from "../shared/theme.constants";
import { registerAppProtocol, registerAppScheme } from "./app-protocol";
import {
  createDocumentPreviews,
  registerDocumentProtocol,
} from "./document-previews";
import captureUncaughtErrors from "./capture-uncaught-errors";
import buildContentSecurityPolicy from "./content-security-policy";
import type { ContentSecurityPolicyOptions } from "./content-security-policy";
import { themePreferenceSchema } from "./core-contract";
import createEmitter from "./ipc-emitter";
import type { Emitter } from "./ipc-emitter";
import registerHandlers from "./ipc-handlers";
import type { Handlers } from "./ipc-handlers";
import createLogger from "./logger";
import type { Logger, LoggerOptions } from "./logger";
import applyQuietStart from "./quiet-start";
import registerCoreHandlers from "./register-core-handlers";
import { openSecureWindow } from "./secure-window";
import type { SecureWindowOptions } from "./secure-window";
import createSerialPortAccess from "./serial-port";
import type { SerialPortAccess } from "./serial-port";
import installSessionGuards from "./session-guards";
import createSettingsStore from "./settings-store";
import {
  acquireSingleInstance,
  findDeepLink,
  relaunchAfterEnd,
} from "./single-instance";
import createThemeBridge from "./theme-bridge";
import type { ThemeBridge, ThemePreferenceStore } from "./theme-bridge";
import createUrlPolicy from "./url-policy";
import type { UrlPolicy } from "./url-policy";
import createWindowState from "./window-state";
import type { WindowStateOptions } from "./window-state";

/** What the app's own code gets to work with once the core is up. */
type AppContext<C extends Contract> = {
  /** The main-process logger. */
  readonly logger: Logger;
  /** Sends the contract's events to the renderer. */
  readonly emitter: Emitter<C>;
  /** The theme preference and its resolved value. */
  readonly theme: ThemeBridge;
  /** The URL rules in force: what is the app, what may leave it. */
  readonly policy: UrlPolicy;
  /** The main window, or `null` while none is open (macOS keeps the app alive without one). */
  readonly getWindow: () => BrowserWindow | null;
  /**
   * Brings the main window to the front, creating it when none is open: also from a hidden app (Cmd+H on
   * macOS), a minimized or hidden window, or while another program is active. For a user's own request (a
   * second launch, a deep link, a notification click, a global shortcut).
   */
  readonly showWindow: () => BrowserWindow;
  /**
   * A printout's preview address (`hd-doc://preview/<token>`, 1.7), opened once within a minute,
   * served with the document's own policy; the window frames it when `documentPreviews` is on.
   */
  readonly previewDocument: (html: string) => string;
  /** The program's serial port (2.3); `null` unless `serialPort` is on. */
  readonly serialPort: SerialPortAccess | null;
  /**
   * From here on the program only ends (2.8.3): call it where a quit can no longer be called off, before the
   * work the quit waits for. A user who opens the program again meanwhile gets no window of the one that is
   * ending; the program starts again by itself, once, when this process has ended.
   */
  readonly beginEnding: () => void;
  /**
   * Who is asked, at that moment, whether the program may start itself again (2.8.3): `false` when somebody
   * else opens or replaces it, as an installer does. `startProgramUpdater` registers itself.
   */
  readonly onReopen: (mayReopen: () => boolean) => void;
};

type DeepLinkOptions<L> = {
  /** The URL scheme the app registers, without `://`, like `my-notes`. */
  scheme: string;
  /**
   * Validates an incoming link and turns it into the app's own typed value, or `null` to
   * ignore it. The URL is untrusted input: accept only known paths and parameters.
   */
  parse: (url: URL) => L | null;
  /** Receives every accepted link, after the main window exists. */
  onLink: (link: L) => void;
  /**
   * Make this app the system's handler of the scheme at start. Default: `true`. Turn it off
   * where the installer owns the registration, and in tests that must not touch the machine.
   */
  register?: boolean;
};

type StartAppOptions<C extends Contract, L> = {
  /** The app's IPC contract. */
  contract: C;
  /** Builds the handler of every request–response channel. Called once, before the window opens. */
  handlers: (context: AppContext<C>) => Handlers<C>;
  /** Absolute path of the bundled renderer (the folder that holds `index.html`). */
  rendererRoot: string;
  /** The main window: at least the absolute path of the bundled preload script. */
  window: Omit<SecureWindowOptions, "policy" | "onLoadError">;
  /** Content-Security-Policy additions: API origins, the theme boot script hash. */
  contentSecurityPolicy?: Omit<ContentSecurityPolicyOptions, "devServerUrl">;
  /**
   * Files of the renderer build served with their own policy, by path (`registerAppProtocol`): a document the app
   * frames (allow it with `contentSecurityPolicy.frameSrc`).
   */
  documentPolicies?: Readonly<Record<string, string>>;
  /**
   * The window may frame printout previews (`previewDocument`, `hd-doc:` in its `frame-src`).
   * Default: off.
   */
  documentPreviews?: boolean;
  /** Hosts whose `https://` links open in the system browser. Default: none. */
  externalHosts?: readonly string[] | "any-https";
  /** Permissions the app's own pages may use beside writing to the clipboard. Default: none. */
  permissions?: readonly string[];
  /**
   * The program reads one serial port, a scale's (2.3): its page may use the port the user chose
   * through `context.serialPort`, and no other device. Default: off.
   */
  serialPort?: boolean;
  /** Logger settings. */
  log?: LoggerOptions;
  /** Where the theme preference lives. Default: a `theme.json` file in `userData`. */
  themeStore?: ThemePreferenceStore;
  /** Deep link handling. Leave it out for an app without a URL scheme. */
  deepLink?: DeepLinkOptions<L>;
  /**
   * The app's language for Chromium (1.13): dates in `<input type="date">` ("gg.aa.yyyy"),
   * `navigator.language`, `Intl` defaults. Default `tr-TR`, whatever the computer's language: a
   * Han Dijit program is Turkish, and on an English Mac or PC the date fields said "mm/dd/yyyy".
   * Set before `ready` (measured on macOS 27 with an English user: the switch takes effect).
   */
  locale?: string;
  /**
   * Remember the main window's place (`createWindowState`): every main window opens where the last one was,
   * on a display that is still attached. The default size is `window.width` × `window.height` when given.
   * Created after `beforeWindow`, so a `store` may read a settings store opened there. Default: off.
   */
  windowState?: WindowStateOptions;
  /**
   * Runs after the security setup and before the window: migrations, opening a database. Never
   * the secret store here: an operating system prompt for it would hold the window back.
   */
  beforeWindow?: (context: AppContext<C>) => Promise<void> | void;
  /**
   * Runs once the main window is on screen (1.10), not awaited: the secret store, the session's
   * restore, anything that may wait on an operating system prompt (the macOS keychain). The window
   * already shows the program's own waiting state meanwhile. A failure is logged.
   */
  afterWindow?: (context: AppContext<C>) => Promise<void> | void;
};

const createThemeFileStore = async (): Promise<ThemePreferenceStore> => {
  const store = await createSettingsStore({
    schema: z.object({
      theme: themePreferenceSchema.default(DEFAULT_THEME_PREFERENCE),
    }),
    fileName: "theme.json",
  });
  return {
    get: (): ThemePreference => store.get().theme,
    set: (theme) => store.set({ theme }),
  };
};

/** The language every Han Dijit program runs in (1.13). */
const APP_LOCALE = "tr-TR";

/** How long `afterWindow` waits for the `show` event of a window that was told to show. */
const SHOW_EVENT_GRACE_MS = 1_000;

const registerScheme = (scheme: string): void => {
  const script = process.argv[1];
  if (app.isPackaged || script === undefined) {
    app.setAsDefaultProtocolClient(scheme);
    return;
  }
  // An unpackaged app is "electron <script>": Windows needs both to start it from a link.
  app.setAsDefaultProtocolClient(scheme, process.execPath, [resolve(script)]);
};

/**
 * Starts an app in the one order that is safe: single-instance lock → scheme registration →
 * `ready` → protocol handler, permission and navigation guards, IPC handlers → `beforeWindow`
 * → window → `afterWindow` once it shows. No window exists before the security setup does, and
 * nothing that may wait on an operating system prompt runs before the window is on screen.
 *
 * Resolves with `null` when another instance already runs; that instance is focused and
 * receives this launch's deep link, and this process quits.
 */
const startApp = async <C extends Contract, L = never>({
  contract,
  handlers,
  rendererRoot,
  window: windowOptions,
  contentSecurityPolicy: givenPolicy = {},
  documentPolicies,
  documentPreviews = false,
  externalHosts,
  permissions,
  serialPort: hasSerialPort = false,
  log,
  themeStore,
  deepLink,
  locale = APP_LOCALE,
  windowState: windowStateOptions,
  beforeWindow,
  afterWindow,
}: StartAppOptions<C, L>): Promise<AppContext<C> | null> => {
  // Before the first window, whoever opens it.
  applyQuietStart();
  // Before anything else and before `ready`: Chromium reads its language at start.
  app.commandLine.appendSwitch("lang", locale);
  let context: AppContext<C> | null = null;
  // Links that arrive before the window exists (a cold start through the URL scheme) wait here.
  const earlyLinks: string[] = [];

  const acceptLink = (raw: string | undefined): void => {
    if (deepLink === undefined || raw === undefined) return;
    if (context === null) {
      // Bounded: only a launch storm before `ready` could add more than one.
      if (earlyLinks.length < 16) earlyLinks.push(raw);
      return;
    }
    const url = URL.parse(raw);
    // The app's own parser and receiver run on untrusted input from an OS event: a throw
    // there is logged, it does not become an uncaught exception that ends the app.
    try {
      const link =
        url !== null && url.protocol === `${deepLink.scheme.toLowerCase()}:`
          ? deepLink.parse(url)
          : null;
      if (link === null) {
        context.logger.warn("Ignored a deep link that did not validate");
        return;
      }
      deepLink.onLink(link);
    } catch (error) {
      context.logger.error("A deep link could not be handled", { error });
    }
  };

  let isEnding = false;
  let isReopening = false;
  let mayReopen = (): boolean => true;
  /** Whether the program is ending: opened again now, it starts once more after its end. */
  const reopensAfterEnd = (link?: string): boolean => {
    if (isEnding && !isReopening && mayReopen()) {
      isReopening = true;
      relaunchAfterEnd(deepLink?.scheme, link);
    }
    return isEnding;
  };

  const hasLock = acquireSingleInstance(({ argv }) => {
    const link =
      deepLink === undefined ? undefined : findDeepLink(argv, deepLink.scheme);
    if (reopensAfterEnd(link)) return;
    context?.showWindow();
    acceptLink(link);
  });
  if (!hasLock) {
    app.quit();
    return null;
  }

  registerAppScheme();
  const logger = createLogger(log);
  captureUncaughtErrors(logger);

  if (deepLink !== undefined) {
    if (deepLink.register !== false) registerScheme(deepLink.scheme);
    // macOS delivers links through this event, also for the launch that starts the app.
    app.on("open-url", (event, url) => {
      event.preventDefault();
      context?.showWindow();
      acceptLink(url);
    });
  }

  // Windows and Linux would get Electron's own English menu bar (File, Edit, View) over the program;
  // the page itself answers the editing shortcuts (copy, paste, undo, select all). macOS keeps the
  // system's bar, whose menu is where those shortcuts live.
  if (process.platform !== "darwin") Menu.setApplicationMenu(null);
  await app.whenReady();

  const contentSecurityPolicy = documentPreviews
    ? {
        ...givenPolicy,
        frameSrc: [...(givenPolicy.frameSrc ?? []), `${DOCUMENT_SCHEME}:`],
      }
    : givenPolicy;
  const previews = createDocumentPreviews();
  registerDocumentProtocol(previews);

  const policy = createUrlPolicy({ externalHosts });
  const devServerUrl = policy.devServerUrl;
  registerAppProtocol({
    root: rendererRoot,
    contentSecurityPolicy: buildContentSecurityPolicy(contentSecurityPolicy),
    documentPolicies,
  });
  const windowSession =
    windowOptions.webPreferences?.session ?? session.defaultSession;
  const serialPort = hasSerialPort
    ? await createSerialPortAccess(windowSession, { policy })
    : undefined;
  installSessionGuards(windowSession, {
    policy,
    permissions,
    serialPort,
    devContentSecurityPolicy:
      devServerUrl === undefined
        ? undefined
        : buildContentSecurityPolicy({
            ...contentSecurityPolicy,
            devServerUrl,
          }),
  });

  const theme = createThemeBridge(themeStore ?? (await createThemeFileStore()));
  // The system may reset the appearance while it sleeps or is locked; the preference is put
  // back and every window re-applies it.
  powerMonitor.on("resume", theme.reapply);
  powerMonitor.on("unlock-screen", theme.reapply);
  const ipcOptions = {
    policy,
    onError: (error: Error): void => logger.warn(error.message),
  };

  let mainWindow: BrowserWindow | null = null;
  let windowState: Awaited<ReturnType<typeof createWindowState>> | undefined;
  const openWindow = (onRevealed?: () => void): BrowserWindow => {
    const window = openSecureWindow(
      {
        ...windowOptions,
        ...windowState?.bounds(),
        policy,
        onLoadError: (error) =>
          logger.error("The window failed to load", { error }),
      },
      onRevealed
    );
    windowState?.track(window);
    window.once("closed", () => {
      if (mainWindow === window) mainWindow = null;
    });
    mainWindow = window;
    return window;
  };

  const ready: AppContext<C> = {
    logger,
    emitter: createEmitter(contract, { policy }),
    theme,
    policy,
    getWindow: () => mainWindow,
    previewDocument: previews.url,
    serialPort: serialPort ?? null,
    beginEnding: () => {
      isEnding = true;
    },
    onReopen: (ask) => {
      mayReopen = ask;
    },
    showWindow: () => {
      const isMac = process.platform === "darwin";
      // A hidden macOS app (Cmd+H) keeps its windows hidden until the app itself is shown.
      if (isMac) app.show();
      const existing = mainWindow;
      const window = existing ?? openWindow();
      if (window.isMinimized()) window.restore();
      // A new window shows itself on its first frame; an existing one may have been hidden.
      if (existing !== null && !window.isVisible()) window.show();
      // Asked for by the user while another program may be active: taking the focus is the point.
      if (isMac) app.focus({ steal: true });
      window.focus();
      return window;
    },
  };

  registerCoreHandlers({ ...ipcOptions, logger, theme });
  registerHandlers(contract, handlers(ready), ipcOptions);

  // The windows are closed: the program ends, whether or not it said so.
  app.on("will-quit", ready.beginEnding);
  app.on("render-process-gone", (_event, _webContents, details) => {
    logger.error("A renderer process is gone", { ...details });
  });
  app.on("child-process-gone", (_event, details) => {
    logger.error("A child process is gone", { ...details });
  });
  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });
  app.on("activate", () => {
    // Before the first window the start itself opens it, after `beforeWindow`.
    if (context === null) return;
    // A click on the Dock with nothing on screen brings the main window back, however it left.
    if (BrowserWindow.getAllWindows().some((window) => window.isVisible()))
      return;
    if (reopensAfterEnd()) return;
    if (mainWindow === null) openWindow();
    else if (mainWindow.isMinimized()) mainWindow.restore();
    // A page still loading shows itself in a moment, painted (`revealOnce`).
    else if (!mainWindow.webContents.isLoading()) {
      mainWindow.show();
      mainWindow.focus();
    }
  });
  let isFlushed = false;
  let flushing: Promise<void> | undefined;
  app.on("before-quit", (event) => {
    if (isFlushed) return;
    // Hold the quit until the last log lines are on disk, then let it through, once.
    event.preventDefault();
    flushing ??= logger.flush().finally(() => {
      isFlushed = true;
      // Asked again on a later turn, never from a microtask: a quit Electron starts itself (a
      // SIGTERM) emits before-quit from native code and drains microtasks before it returns, so
      // a quit asked there would run inside the held one and be undone when that one returns.
      // The windows would close without quitting and, with window-all-closed kept open on
      // macOS, the process would stay.
      setImmediate(() => app.quit());
    });
  });

  await beforeWindow?.(ready);
  if (windowStateOptions !== undefined) {
    const { width, height } = windowOptions;
    windowState = await createWindowState({
      ...(width !== undefined && height !== undefined
        ? { defaultSize: { width, height } }
        : {}),
      onError: (error) =>
        logger.warn("The window state could not be saved", { error }),
      ...windowStateOptions,
    });
  }
  if (afterWindow === undefined) openWindow();
  else {
    let hasRun = false;
    const runAfterWindow = (): void => {
      if (hasRun) return;
      hasRun = true;
      void Promise.resolve()
        .then(() => afterWindow(ready))
        .catch((error: unknown) => {
          logger.error("The work after the window failed", { error });
        });
    };
    // Shown, but the `show` event may never come: the work then follows a moment later.
    const window = openWindow(
      () => void setTimeout(runAfterWindow, SHOW_EVENT_GRACE_MS)
    );
    // The window shows itself on its first frame; one closed before it never shows.
    if (window.isVisible()) runAfterWindow();
    else {
      window.once("show", runAfterWindow);
      window.once("closed", runAfterWindow);
    }
  }

  context = ready;
  if (deepLink !== undefined) {
    // Windows and Linux pass the link that started the app on its own command line.
    acceptLink(findDeepLink(process.argv, deepLink.scheme));
    for (const link of earlyLinks.splice(0)) acceptLink(link);
  }

  return ready;
};

export type { AppContext, DeepLinkOptions, StartAppOptions };
export default startApp;
