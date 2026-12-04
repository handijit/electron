import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

vi.mock(
  "electron",
  async () => (await import("../helpers/core-electron")).fakeElectron
);

import createWindowState, { restoreBounds } from "../../lib/main/window-state";
import type {
  SavedWindowState,
  WindowStateStore,
} from "../../lib/main/window-state";
import {
  fakeElectron,
  FakeBrowserWindow,
  paths,
  resetElectron,
} from "../helpers/core-electron";

const { screen } = fakeElectron;

const PRIMARY = { x: 0, y: 25, width: 1440, height: 875 };
const SECOND = { x: 1440, y: 0, width: 1920, height: 1080 };
const DEFAULT_SIZE = { width: 1280, height: 820 };

const state = (
  overrides: Partial<SavedWindowState> = {}
): SavedWindowState => ({
  x: 100,
  y: 120,
  width: 1000,
  height: 700,
  isMaximized: false,
  ...overrides,
});

const memoryStore = (initial?: unknown) => {
  let value = initial;
  return {
    get: vi.fn(() => value),
    set: vi.fn(async (next: SavedWindowState) => {
      value = next;
    }),
  } satisfies WindowStateStore;
};

const window = () => new FakeBrowserWindow({});

let directory: string;

beforeEach(async () => {
  resetElectron();
  directory = await mkdtemp(join(tmpdir(), "window-state-"));
  paths.userData = directory;
});

afterEach(async () => {
  await rm(directory, { recursive: true, force: true });
});

describe("restoreBounds", () => {
  test("should open the first window centred at the default size", () => {
    expect(restoreBounds(null, PRIMARY, [PRIMARY], DEFAULT_SIZE)).toEqual(
      DEFAULT_SIZE
    );
  });

  test("should open where the window was, on any attached display", () => {
    expect(restoreBounds(state(), PRIMARY, [PRIMARY], DEFAULT_SIZE)).toEqual({
      x: 100,
      y: 120,
      width: 1000,
      height: 700,
    });
    const onSecond = state({ x: 2000, y: 50 });
    expect(
      restoreBounds(onSecond, PRIMARY, [PRIMARY, SECOND], DEFAULT_SIZE)
    ).toMatchObject({ x: 2000, y: 50 });
  });

  test.each([
    ["right of every display", { x: 1440 - 80, y: 100 }],
    ["left of every display", { x: -1000 - 80, y: 100 }],
    ["above every display", { x: 100, y: 25 - 40 }],
    ["below every display", { x: 100, y: 900 - 40 }],
  ])("should centre a window whose title bar is %s", (_where, place) => {
    expect(
      restoreBounds(state(place), PRIMARY, [PRIMARY], DEFAULT_SIZE)
    ).toEqual({ width: 1000, height: 700 });
  });

  test("should shrink a window larger than its display", () => {
    const large = state({ x: 0, y: 25, width: 3000, height: 2000 });
    expect(restoreBounds(large, PRIMARY, [PRIMARY], DEFAULT_SIZE)).toEqual({
      x: 0,
      y: 25,
      width: 1440,
      height: 875,
    });
    const gone = state({ x: 5000, width: 3000, height: 2000 });
    expect(restoreBounds(gone, PRIMARY, [PRIMARY], DEFAULT_SIZE)).toEqual({
      width: 1440,
      height: 875,
    });
  });
});

describe("createWindowState", () => {
  test("should keep the state in window-state.json and open the next window there", async () => {
    const windowState = await createWindowState({ debounceMs: 5 });
    expect(windowState.bounds()).toEqual({ width: 1200, height: 800 });

    const first = window();
    windowState.track(first as never);
    first.normalBounds = { x: 30, y: 60, width: 900, height: 600 };
    first.emit("resize");
    const file = join(directory, "window-state.json");
    await vi.waitFor(async () =>
      expect(JSON.parse(await readFile(file, "utf8"))).toEqual({
        window: { x: 30, y: 60, width: 900, height: 600, isMaximized: false },
      })
    );

    first.maximized = true;
    first.close();
    await vi.waitFor(async () =>
      expect(JSON.parse(await readFile(file, "utf8")).window.isMaximized).toBe(
        true
      )
    );

    const reopened = await createWindowState();
    expect(reopened.bounds()).toEqual({
      x: 30,
      y: 60,
      width: 900,
      height: 600,
    });
    const second = window();
    reopened.track(second as never);
    expect(second.maximize).toHaveBeenCalledTimes(1);
  });

  test("should read the displays attached when the window opens", async () => {
    screen.getAllDisplays.mockReturnValue([
      { workArea: PRIMARY },
      { workArea: SECOND },
    ]);
    const windowState = await createWindowState({
      store: memoryStore(state({ x: 2000, y: 50 })),
    });
    expect(windowState.bounds()).toMatchObject({ x: 2000, y: 50 });
    screen.getAllDisplays.mockReturnValue([{ workArea: PRIMARY }]);
    expect(windowState.bounds()).toEqual({ width: 1000, height: 700 });
  });

  test("should ignore a saved value that is not a window state", async () => {
    await writeFile(
      join(directory, "window-state.json"),
      '{"window":{"x":"left"}}'
    );
    const fromFile = await createWindowState({ defaultSize: DEFAULT_SIZE });
    expect(fromFile.bounds()).toEqual(DEFAULT_SIZE);

    const windowState = await createWindowState({
      defaultSize: DEFAULT_SIZE,
      store: memoryStore({ x: 1.5, y: 0, width: 10, height: 10 }),
    });
    expect(windowState.bounds()).toEqual(DEFAULT_SIZE);
    const tracked = window();
    windowState.track(tracked as never);
    expect(tracked.maximize).not.toHaveBeenCalled();
  });

  test("should save once after a burst of changes and at once on close", async () => {
    vi.useFakeTimers();
    const store = memoryStore();
    const windowState = await createWindowState({ store, debounceMs: 500 });
    const tracked = window();
    windowState.track(tracked as never);

    for (const name of ["move", "resize", "maximize", "unmaximize"]) {
      tracked.emit(name);
      vi.advanceTimersByTime(400);
    }
    expect(store.set).not.toHaveBeenCalled();
    vi.advanceTimersByTime(100);
    expect(store.set).toHaveBeenCalledTimes(1);
    expect(store.set).toHaveBeenLastCalledWith({
      x: 10,
      y: 20,
      width: 1000,
      height: 700,
      isMaximized: false,
    });

    tracked.emit("resize");
    tracked.close();
    expect(store.set).toHaveBeenCalledTimes(2);
    // The pending debounce was replaced by the save on close, and the closed window is no longer tracked.
    vi.advanceTimersByTime(1000);
    tracked.emit("resize");
    vi.advanceTimersByTime(1000);
    expect(store.set).toHaveBeenCalledTimes(2);
  });

  test("should stop tracking when asked", async () => {
    vi.useFakeTimers();
    const store = memoryStore();
    const windowState = await createWindowState({ store });
    const tracked = window();
    const stop = windowState.track(tracked as never);
    tracked.emit("move");
    stop();
    vi.advanceTimersByTime(1000);
    tracked.emit("close");
    expect(store.set).not.toHaveBeenCalled();
  });

  test("should not read a window that is gone", async () => {
    vi.useFakeTimers();
    const store = memoryStore();
    const windowState = await createWindowState({ store });
    const tracked = window();
    windowState.track(tracked as never);
    tracked.emit("resize");
    tracked.isClosed = true;
    vi.advanceTimersByTime(1000);
    expect(store.set).not.toHaveBeenCalled();
    expect(tracked.getNormalBounds).not.toHaveBeenCalled();
  });

  test("should report a failed save, and survive one without a reporter", async () => {
    const failure = new Error("disk full");
    const store = memoryStore();
    store.set.mockRejectedValue(failure);
    const onError = vi.fn();
    const reported = await createWindowState({ store, onError });
    const first = window();
    reported.track(first as never);
    first.close();
    await vi.waitFor(() => expect(onError).toHaveBeenCalledWith(failure));

    const silent = await createWindowState({ store });
    const second = window();
    silent.track(second as never);
    second.close();
    await vi.waitFor(() => expect(store.set).toHaveBeenCalledTimes(2));
  });
});
