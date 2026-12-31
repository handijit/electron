import { app, BrowserWindow, dialog } from "electron";

import QUIET_SWITCH from "../shared/quiet-switch.constants";

/**
 * Started with `--handijit-quiet`, the program leaves the computer to the person who works on it
 * (ELECTRON_APP section 16). Every window of the process, whoever opens it, comes without the focus and fully
 * transparent, takes neither a key nor a click, and draws on as if it were in front; what the program
 * asks about the focus is answered as if it had it. An error box of the system goes to stderr. Nothing else differs: license, data folder
 * and security are those of any start. The same as qa's `quiet.cjs`, which a packaged program's fuses
 * keep out. Call it before `ready`. Answers whether the start is quiet.
 */
const applyQuietStart = (): boolean => {
  if (!app.commandLine.hasSwitch(QUIET_SWITCH)) return false;

  let front: BrowserWindow | null = null;
  // Whether the program lets a window have the focus: a customer's monitor never does.
  const isOpenToFocus = new WeakMap<BrowserWindow, boolean>();
  const bringForward = (window: BrowserWindow): void => {
    if (isOpenToFocus.get(window) === true) front = window;
  };
  const focused = (): BrowserWindow | null =>
    front !== null && !front.isDestroyed() && front.isVisible() ? front : null;
  // Electron's own, before they are replaced; called with their window below.
  const { isFocusable, setFocusable } = BrowserWindow.prototype;

  // Neither in the Dock nor able to come forward by itself.
  if (process.platform === "darwin") app.setActivationPolicy("accessory");
  // `showWindow`, `activate`, the sign-in's return and app-kit's own windows all go through these.
  app.focus = () => undefined;
  app.show = () => undefined;
  Object.assign(BrowserWindow.prototype, {
    show(this: BrowserWindow) {
      bringForward(this);
      this.showInactive();
    },
    focus(this: BrowserWindow) {
      bringForward(this);
    },
    isFocused(this: BrowserWindow) {
      return focused() === this;
    },
    isFocusable(this: BrowserWindow) {
      return isOpenToFocus.get(this) === true;
    },
    setFocusable(this: BrowserWindow, isOpen: boolean) {
      isOpenToFocus.set(this, isOpen);
    },
  });
  BrowserWindow.getFocusedWindow = focused;
  // No window of the program's: it would open over the person's work, whoever asks for it.
  dialog.showErrorBox = (title, text) => {
    process.stderr.write(`${title}: ${text}\n`);
  };

  // A transparent window behind another one keeps drawing.
  app.commandLine.appendSwitch("disable-backgrounding-occluded-windows");
  app.commandLine.appendSwitch("disable-renderer-backgrounding");
  // A window is created hidden, as every Han Dijit package does: the system itself brings the program forward
  // for one created with Electron's default `show: true`, before anything here can answer.
  app.on("browser-window-created", (_event, window) => {
    isOpenToFocus.set(window, isFocusable.call(window));
    setFocusable.call(window, false);
    window.setIgnoreMouseEvents(true);
    window.setOpacity(0);
    window.webContents.setBackgroundThrottling(false);
  });
  return true;
};

export default applyQuietStart;
