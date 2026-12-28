import { EventEmitter } from "node:events";

import { vi } from "vitest";

// A scripted stand-in for the parts of `electron` the main entry touches. A test file mocks
// `electron` with `fakeElectron` and calls `resetElectron()` in `beforeEach`.

type Handler = (...args: never[]) => unknown;

const createWebContents = (url = "app://bundle/") => {
  const contents = Object.assign(new EventEmitter(), {
    url,
    destroyed: false,
    loading: false,
    isLoading: vi.fn((): boolean => contents.loading),
    getURL: vi.fn((): string => contents.url),
    isDestroyed: vi.fn((): boolean => contents.destroyed),
    send: vi.fn(),
    setWindowOpenHandler: vi.fn(),
    getPrintersAsync: vi.fn(
      async (): Promise<{ name: string }[]> => []
    ) as ReturnType<typeof vi.fn>,
    print: vi.fn(),
  });
  return contents;
};

type FakeWebContents = ReturnType<typeof createWebContents>;

class FakeBrowserWindow extends EventEmitter {
  static instances: FakeBrowserWindow[] = [];
  /** When set, the next windows' `loadURL` rejects with it. */
  static loadFailure: Error | null = null;
  static getAllWindows = vi.fn((): FakeBrowserWindow[] =>
    FakeBrowserWindow.instances.filter((window) => !window.isClosed)
  );
  static fromWebContents = vi.fn(
    (contents: unknown): FakeBrowserWindow | null =>
      FakeBrowserWindow.instances.find(
        (window) => window.webContents === contents
      ) ?? null
  );

  readonly options: Record<string, unknown>;
  readonly webContents: FakeWebContents = createWebContents();
  isClosed = false;
  minimized = false;
  visible = true;
  maximized = false;
  backgroundColor = "#000000";
  normalBounds = { x: 10, y: 20, width: 1000, height: 700 };
  loadURL = vi.fn((): Promise<void> =>
    FakeBrowserWindow.loadFailure === null
      ? Promise.resolve()
      : Promise.reject(FakeBrowserWindow.loadFailure)
  );
  show = vi.fn();
  focus = vi.fn();
  restore = vi.fn();
  isMinimized = vi.fn((): boolean => this.minimized);
  isVisible = vi.fn((): boolean => this.visible);
  isMaximized = vi.fn((): boolean => this.maximized);
  isDestroyed = vi.fn((): boolean => this.isClosed);
  maximize = vi.fn(() => {
    this.maximized = true;
  });
  getNormalBounds = vi.fn(() => ({ ...this.normalBounds }));
  getBackgroundColor = vi.fn((): string => this.backgroundColor);
  setBackgroundColor = vi.fn((color: string) => {
    this.backgroundColor = color;
  });

  constructor(options: Record<string, unknown>) {
    super();
    this.options = options;
    FakeBrowserWindow.instances.push(this);
  }

  close(): void {
    this.emit("close");
    this.isClosed = true;
    this.emit("closed");
  }
}

class FakeTray extends EventEmitter {
  static instances: FakeTray[] = [];
  readonly icon: unknown;
  destroyed = false;
  setToolTip = vi.fn();
  setContextMenu = vi.fn();
  isDestroyed = vi.fn((): boolean => this.destroyed);
  destroy = vi.fn(() => {
    this.destroyed = true;
  });

  constructor(icon: unknown) {
    super();
    this.icon = icon;
    FakeTray.instances.push(this);
  }
}

/** `Menu.buildFromTemplate` answers the template it was given, so a test reads the menu. */
const Menu = {
  buildFromTemplate: vi.fn((template: unknown[]) => ({ template })),
  setApplicationMenu: vi.fn<(menu: null) => void>(),
};

const dialog = { showErrorBox: vi.fn<(title: string, text: string) => void>() };

const paths: Record<string, string> = {};

const app = Object.assign(new EventEmitter(), {
  isPackaged: false,
  getPath: vi.fn((name: string): string => paths[name] ?? `/tmp/${name}`),
  getName: vi.fn(() => "Notlarım"),
  getVersion: vi.fn(() => "1.0.0"),
  commandLine: {
    hasSwitch: vi.fn<(name: string) => boolean>(() => false),
    getSwitchValue: vi.fn<(name: string) => string>(() => ""),
    appendSwitch: vi.fn<(name: string, value?: string) => void>(),
  },
  requestSingleInstanceLock: vi.fn((): boolean => true),
  releaseSingleInstanceLock: vi.fn(),
  relaunch: vi.fn(),
  quit: vi.fn(),
  exit: vi.fn(),
  whenReady: vi.fn(async (): Promise<void> => undefined),
  isReady: vi.fn((): boolean => true),
  setAsDefaultProtocolClient: vi.fn(),
  show: vi.fn(),
  focus: vi.fn(),
});

const PRIMARY_WORK_AREA = { x: 0, y: 25, width: 1440, height: 875 };
const screen = {
  getPrimaryDisplay: vi.fn(() => ({ workArea: PRIMARY_WORK_AREA })),
  getAllDisplays: vi.fn((): { workArea: typeof PRIMARY_WORK_AREA }[] => [
    { workArea: PRIMARY_WORK_AREA },
  ]),
};

const nativeTheme = Object.assign(new EventEmitter(), {
  themeSource: "system" as string,
  shouldUseDarkColors: false,
});

const handlers = new Map<string, Handler>();
const ipcMain = {
  handle: vi.fn((channel: string, handler: Handler) => {
    handlers.set(channel, handler);
  }),
  removeHandler: vi.fn((channel: string) => {
    handlers.delete(channel);
  }),
};

const protocolHandlers = new Map<string, (request: Request) => unknown>();
const protocol = {
  registerSchemesAsPrivileged: vi.fn(),
  handle: vi.fn((scheme: string, handler: (request: Request) => unknown) => {
    protocolHandlers.set(scheme, handler);
  }),
};

const createSession = () =>
  Object.assign(new EventEmitter(), {
    setPermissionRequestHandler: vi.fn(),
    setPermissionCheckHandler: vi.fn(),
    setDevicePermissionHandler: vi.fn(),
    webRequest: { onHeadersReceived: vi.fn() },
  });

const session = { defaultSession: createSession() };

const allContents: FakeWebContents[] = [];

const fakeElectron = {
  dialog,
  app,
  BrowserWindow: FakeBrowserWindow,
  Tray: FakeTray,
  Menu,
  nativeTheme,
  ipcMain,
  protocol,
  net: { fetch: vi.fn() },
  session,
  screen,
  shell: { openExternal: vi.fn(async (): Promise<void> => undefined) },
  powerMonitor: new EventEmitter(),
  webContents: { getAllWebContents: vi.fn(() => allContents) },
  safeStorage: {
    isAsyncEncryptionAvailable: vi.fn(async (): Promise<boolean> => true),
    getSelectedStorageBackend: vi.fn((): string => "gnome_libsecret"),
    encryptStringAsync: vi.fn(async (value: string): Promise<Buffer> =>
      Buffer.from(`enc:${value}`)
    ),
    decryptStringAsync: vi.fn(async (data: Buffer) => ({
      result: data.toString().slice(4),
      shouldReEncrypt: false,
    })),
  },
};

const isMock = (value: unknown): value is { mockReset: () => void } =>
  typeof value === "function" && "mockReset" in value;

const resetElectron = (): void => {
  // `clearMocks` keeps an implementation a test set with `mockReturnValue`; this puts the
  // original one back.
  for (const part of [
    app,
    ipcMain,
    protocol,
    fakeElectron.net,
    fakeElectron.shell,
    fakeElectron.webContents,
    fakeElectron.safeStorage,
    app.commandLine,
    screen,
    Menu,
  ]) {
    for (const value of Object.values(part))
      if (isMock(value)) value.mockReset();
  }
  FakeBrowserWindow.getAllWindows.mockReset();
  FakeBrowserWindow.fromWebContents.mockReset();
  FakeBrowserWindow.instances.length = 0;
  FakeBrowserWindow.loadFailure = null;
  FakeTray.instances.length = 0;
  for (const emitter of [app, nativeTheme, fakeElectron.powerMonitor]) {
    emitter.removeAllListeners();
  }
  for (const key of Object.keys(paths)) delete paths[key];
  app.isPackaged = false;
  nativeTheme.themeSource = "system";
  nativeTheme.shouldUseDarkColors = false;
  handlers.clear();
  protocolHandlers.clear();
  allContents.length = 0;
  session.defaultSession = createSession();
};

export type { FakeWebContents };
export {
  allContents,
  createSession,
  createWebContents,
  fakeElectron,
  FakeBrowserWindow,
  FakeTray,
  handlers,
  paths,
  protocolHandlers,
  resetElectron,
};
