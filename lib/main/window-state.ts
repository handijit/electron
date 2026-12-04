import { screen } from "electron";
import type { BrowserWindow, Rectangle } from "electron";
import { z } from "zod";

import type { Unsubscribe } from "../types";
import createSettingsStore from "./settings-store";

/** What is kept of a window: its normal (not maximized) bounds and whether it was maximized. */
type SavedWindowState = {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly isMaximized: boolean;
};

/** Where the state lives, such as a key of the app's own settings store. */
type WindowStateStore = {
  /** The saved state, or nothing before the first save. A value that is not a state is ignored. */
  get: () => unknown;
  /** Saves the state. */
  set: (state: SavedWindowState) => Promise<unknown>;
};

type WindowStateOptions = {
  /** The size of the first window, and of one whose saved place is gone. Default: 1200 × 800. */
  defaultSize?: { width: number; height: number };
  /** Where the state lives. Default: a `window-state.json` file in `userData`. */
  store?: WindowStateStore;
  /** How long a moving or resizing window rests before its state is saved, in milliseconds. Default: `500`. */
  debounceMs?: number;
  /** Called when a save fails. Default: the failure is ignored (the window keeps working). */
  onError?: (error: unknown) => void;
};

/** The position and size a window opens with: no `x`/`y` means centred. */
type WindowBounds = {
  readonly x?: number;
  readonly y?: number;
  readonly width: number;
  readonly height: number;
};

/** Remembers where a window was and opens the next one there. */
type WindowState = {
  /**
   * The window options of the next window, for the displays attached now: the saved place when its title bar
   * is on one of them, otherwise the saved size centred. A size larger than the display is shrunk to it.
   */
  readonly bounds: () => WindowBounds;
  /**
   * Saves the window's state while it moves, resizes or (un)maximizes (debounced) and when it closes, and
   * maximizes it when the saved one was. Returns the function that stops tracking it.
   */
  readonly track: (window: BrowserWindow) => Unsubscribe;
};

const DEFAULT_SIZE = { width: 1200, height: 800 };
const DEFAULT_DEBOUNCE_MS = 500;
/** How much of the title bar must stay on a display, in pixels, for the window to be reachable there. */
const REACHABLE_WIDTH = 80;
const REACHABLE_HEIGHT = 40;
const CHANGE_EVENTS = ["resize", "move", "maximize", "unmaximize"] as const;

const windowStateSchema = z.object({
  x: z.number().int(),
  y: z.number().int(),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  isMaximized: z.boolean(),
});

const isReachableOn = (saved: SavedWindowState, area: Rectangle): boolean =>
  saved.x + REACHABLE_WIDTH > area.x &&
  saved.y + REACHABLE_HEIGHT > area.y &&
  saved.x < area.x + area.width - REACHABLE_WIDTH &&
  saved.y < area.y + area.height - REACHABLE_HEIGHT;

const fitTo = (
  size: { width: number; height: number },
  area: Rectangle
): { width: number; height: number } => ({
  width: Math.min(size.width, area.width),
  height: Math.min(size.height, area.height),
});

/**
 * The bounds a saved state gives on the displays attached now. A monitor that was unplugged never leaves the
 * window out of sight: the window then opens centred, at most as large as the primary display.
 */
const restoreBounds = (
  saved: SavedWindowState | null,
  primary: Rectangle,
  others: readonly Rectangle[],
  defaultSize: { width: number; height: number }
): WindowBounds => {
  if (saved !== null) {
    const area = [primary, ...others].find((candidate) =>
      isReachableOn(saved, candidate)
    );
    if (area !== undefined)
      return { x: saved.x, y: saved.y, ...fitTo(saved, area) };
  }
  return fitTo(saved ?? defaultSize, primary);
};

const createFileStore = async (): Promise<WindowStateStore> => {
  const file = await createSettingsStore({
    schema: z.object({ window: windowStateSchema.optional() }),
    fileName: "window-state.json",
  });
  return {
    get: () => file.get().window,
    set: (state) => file.set({ window: state }),
  };
};

/**
 * Remembers the main window's place: its normal bounds and maximized state are saved as it changes (debounced)
 * and when it closes, and the next window opens there, on a display that is still attached. Call after `ready`
 * (the displays are known only then); `startApp({ windowState })` does it for the main window.
 */
const createWindowState = async ({
  defaultSize = DEFAULT_SIZE,
  store,
  debounceMs = DEFAULT_DEBOUNCE_MS,
  onError,
}: WindowStateOptions = {}): Promise<WindowState> => {
  const target = store ?? (await createFileStore());
  const saved = (): SavedWindowState | null => {
    const parsed = windowStateSchema.safeParse(target.get());
    return parsed.success ? parsed.data : null;
  };

  return {
    bounds: () =>
      restoreBounds(
        saved(),
        screen.getPrimaryDisplay().workArea,
        screen.getAllDisplays().map((display) => display.workArea),
        defaultSize
      ),
    track: (window) => {
      let timer: NodeJS.Timeout | undefined;
      const save = (): void => {
        clearTimeout(timer);
        timer = undefined;
        if (window.isDestroyed()) return;
        const { x, y, width, height } = window.getNormalBounds();
        target
          .set({ x, y, width, height, isMaximized: window.isMaximized() })
          .catch((error: unknown) => onError?.(error));
      };
      const schedule = (): void => {
        clearTimeout(timer);
        timer = setTimeout(save, debounceMs);
      };
      const stop = (): void => {
        clearTimeout(timer);
        for (const name of CHANGE_EVENTS)
          window.removeListener(name as "resize", schedule);
        window.removeListener("close", save);
        window.removeListener("closed", stop);
      };

      for (const name of CHANGE_EVENTS) window.on(name as "resize", schedule);
      window.on("close", save);
      window.once("closed", stop);
      if (saved()?.isMaximized === true) window.maximize();
      return stop;
    },
  };
};

export type {
  SavedWindowState,
  WindowBounds,
  WindowState,
  WindowStateOptions,
  WindowStateStore,
};
export { restoreBounds };
export default createWindowState;
