import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import applyQuietStart from "../../lib/main/quiet-start";
import QUIET_SWITCH from "../../lib/shared/quiet-switch.constants";
import { fakeElectron, paths, resetElectron } from "../helpers/core-electron";

type Call = readonly [name: string, ...args: unknown[]];

// The shared fake keeps its methods on each window; a quiet start replaces Electron's on the prototype.
const { Window, windows } = vi.hoisted(() => {
  const windows: InstanceType<typeof Window>[] = [];
  class Window {
    static getFocusedWindow = (): unknown => "electron's";
    static getAllWindows = () => windows;
    readonly calls: Call[] = [];
    readonly listeners = new Map<string, () => void>();
    readonly webContents = {
      on: () => undefined,
      once: () => undefined,
      isLoading: () => false,
      setWindowOpenHandler: () => undefined,
      setBackgroundThrottling: (isAllowed: boolean) =>
        this.calls.push(["throttling", isAllowed]),
    };
    focusable: boolean;
    visible = false;
    destroyed = false;
    constructor(options: { focusable?: boolean } = {}) {
      this.focusable = options.focusable !== false;
      windows.push(this);
      onCreated(this);
    }
    once(name: string, listener: () => void) {
      this.listeners.set(name, listener);
    }
    loadURL = async () => undefined;
    isDestroyed = () => this.destroyed;
    isMinimized = () => false;
    isVisible = () => this.visible;
    show() {
      this.calls.push(["show"]);
      this.visible = true;
    }
    showInactive() {
      this.calls.push(["showInactive"]);
      this.visible = true;
    }
    focus() {
      this.calls.push(["focus"]);
    }
    isFocused() {
      return false;
    }
    isFocusable() {
      return this.focusable;
    }
    setFocusable(isOpen: boolean) {
      this.focusable = isOpen;
      this.calls.push(["focusable", isOpen]);
    }
    setIgnoreMouseEvents(isIgnored: boolean) {
      this.calls.push(["ignoreMouse", isIgnored]);
    }
    setOpacity(opacity: number) {
      this.calls.push(["opacity", opacity]);
    }
  }
  let onCreated: (window: Window) => void = () => undefined;
  return {
    windows,
    Window: Object.assign(Window, {
      whenCreated: (listener: (window: Window) => void) => {
        onCreated = listener;
      },
    }),
  };
});

vi.mock("electron", async () => ({
  ...(await import("../helpers/core-electron")).fakeElectron,
  BrowserWindow: Window,
}));
vi.mock("../../lib/main/capture-uncaught-errors", () => ({
  default: vi.fn(() => () => undefined),
}));

import startApp from "../../lib/main/start-app";
import defineContract from "../../lib/shared/define-contract";

const app = fakeElectron.app as typeof fakeElectron.app & {
  setActivationPolicy: ReturnType<typeof vi.fn>;
};
const platform = Object.getOwnPropertyDescriptor(process, "platform");
const original = Object.getOwnPropertyDescriptors(Window.prototype);
const { getFocusedWindow } = Window;
const { show, focus } = app;
let directory: string;

const start = (isQuiet: boolean) => {
  app.commandLine.hasSwitch.mockImplementation(
    (name) => isQuiet && name === QUIET_SWITCH
  );
  return startApp({
    contract: defineContract({ invoke: {}, events: {} }),
    handlers: () => ({}),
    rendererRoot: directory,
    window: { preload: "/app/preload.cjs" },
  });
};

const names = (window: InstanceType<typeof Window>) =>
  window.calls.map(([name]) => name);

const { showErrorBox } = fakeElectron.dialog;

beforeEach(async () => {
  resetElectron();
  directory = await mkdtemp(join(tmpdir(), "quiet-start-"));
  paths.userData = join(directory, "user");
  paths.logs = join(directory, "logs");
  Object.defineProperty(process, "platform", {
    value: "darwin",
    configurable: true,
  });
  app.setActivationPolicy = vi.fn();
  Window.whenCreated((window) =>
    app.emit("browser-window-created", {}, window)
  );
});

afterEach(async () => {
  Object.defineProperty(process, "platform", platform as PropertyDescriptor);
  for (const name of Object.keys(Window.prototype))
    Reflect.deleteProperty(Window.prototype, name);
  Object.defineProperties(Window.prototype, original);
  Window.getFocusedWindow = getFocusedWindow;
  Object.assign(app, { show, focus });
  fakeElectron.dialog.showErrorBox = showErrorBox;
  windows.length = 0;
  await rm(directory, { recursive: true, force: true });
});

describe("startApp with --handijit-quiet", () => {
  test("should open every window unseen, whoever creates it", async () => {
    await start(true);
    const other = new Window();
    for (const window of [windows[0], other])
      expect(window?.calls).toEqual([
        ["focusable", false],
        ["ignoreMouse", true],
        ["opacity", 0],
        ["throttling", false],
      ]);
    expect(app.commandLine.appendSwitch.mock.calls.flat()).toEqual(
      expect.arrayContaining([
        "disable-backgrounding-occluded-windows",
        "disable-renderer-backgrounding",
      ])
    );
  });

  test("should leave the Dock before the first window (macOS only)", async () => {
    app.setActivationPolicy.mockImplementation(() => {
      expect(app.whenReady).not.toHaveBeenCalled();
      expect(windows).toHaveLength(0);
    });
    await start(true);
    expect(app.setActivationPolicy.mock.calls).toEqual([["accessory"]]);

    app.setActivationPolicy.mockClear();
    Object.defineProperty(process, "platform", {
      value: "win32",
      configurable: true,
    });
    await start(true);
    expect(app.setActivationPolicy).not.toHaveBeenCalled();
  });

  test("should never take the focus: first frame, showWindow, activate", async () => {
    const context = await start(true);
    const [window] = windows as [InstanceType<typeof Window>];
    window.listeners.get("ready-to-show")?.();
    expect(names(window).slice(4)).toEqual(["showInactive"]);

    window.visible = false;
    app.emit("activate");
    window.visible = false;
    context?.showWindow();
    fakeElectron.app.focus({ steal: true });
    expect(names(window).slice(4)).toEqual([
      "showInactive",
      "showInactive",
      "showInactive",
    ]);
    expect(show).not.toHaveBeenCalled();
    expect(focus).not.toHaveBeenCalled();
  });

  test("should answer the program as if its windows had the focus", async () => {
    await start(true);
    const [main] = windows as [InstanceType<typeof Window>];
    expect(Window.getFocusedWindow()).toBeNull();
    main.show();
    expect(Window.getFocusedWindow()).toBe(main);
    const dialog = new Window();
    dialog.show();
    expect([main.isFocused(), dialog.isFocused()]).toEqual([false, true]);
    main.focus();
    expect([main.isFocused(), dialog.isFocused()]).toEqual([true, false]);

    const monitor = new Window({ focusable: false });
    monitor.show();
    expect(monitor.isFocusable()).toBe(false);
    expect(Window.getFocusedWindow()).toBe(main);
    monitor.setFocusable(true);
    monitor.focus();
    expect(monitor.isFocused()).toBe(true);
    // Electron's own stays off, whatever the program asks.
    expect(monitor.focusable).toBe(false);
    monitor.destroyed = true;
    expect(Window.getFocusedWindow()).toBeNull();
  });

  test("should change nothing without the switch", async () => {
    const context = await start(false);
    const [window] = windows as [InstanceType<typeof Window>];
    expect(window.calls).toEqual([]);
    expect(Object.getOwnPropertyDescriptors(Window.prototype)).toEqual(
      original
    );
    expect(Window.getFocusedWindow).toBe(getFocusedWindow);
    expect(app.setActivationPolicy).not.toHaveBeenCalled();
    expect(app.commandLine.appendSwitch.mock.calls).toEqual([
      ["lang", "tr-TR"],
    ]);
    expect(app.listenerCount("browser-window-created")).toBe(0);
    context?.showWindow();
    expect(names(window)).toEqual(["show", "focus"]);
    expect(show).toHaveBeenCalledTimes(1);
    expect(focus).toHaveBeenCalledWith({ steal: true });
  });

  test("writes an error box of the system to the log, whoever opens it", async () => {
    const write = vi
      .spyOn(process.stderr, "write")
      .mockImplementation(() => true);
    try {
      fakeElectron.app.commandLine.hasSwitch.mockImplementation(
        (name) => name === QUIET_SWITCH
      );
      applyQuietStart();
      fakeElectron.dialog.showErrorBox("Notlarım açılamadı", "Yer yok.");
      expect(showErrorBox).not.toHaveBeenCalled();
      expect(write).toHaveBeenCalledWith("Notlarım açılamadı: Yer yok.\n");
    } finally {
      write.mockRestore();
    }
  });
});
