import { join } from "node:path";

import { app } from "electron";

import { reportFullDisk } from "./disk-room";
import { isFileHeld, releaseFile, takeFile } from "./instance-lock";

/** What a second launch of the app hands over to the running one. */
type SecondInstance = {
  /** Command line of the second launch. Untrusted: anyone can start the app with any arguments. */
  readonly argv: readonly string[];
  /** Working directory of the second launch. */
  readonly workingDirectory: string;
};

/** How long a launch waits for an instance that is starting or ending before it gives way. */
const PATIENCE_MS = 15_000;
const POLL_MS = 50;
/** How long the owner waits for a launch that is only looking whether it can be reached. */
const LOOK_MS = 1_000;
/** On the command line of a launch that started itself again. */
const SECOND_TRY = "--instance-second-try";

/** Nothing else may run meanwhile: a turn of the loop could reach `ready` before the schemes are registered. */
const pause = (ms: number): void => {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
};

/**
 * Whether the data folder is this process's. Electron's own lock does not settle it: two launches at the
 * same moment were both given it (macOS, 18 of 45 pairs). So a file in the folder says whose it is,
 * and Electron's lock only carries a second launch over to the first. That one is asked for once the
 * owner has it, which a second file says; a launch that finds the owner gone meanwhile takes its place.
 */
const ownsDataFolder = (): boolean => {
  const folder = app.getPath("userData");
  const owner = join(folder, "instance.lock");
  const reachable = join(folder, "instance.ready");
  const until = Date.now() + PATIENCE_MS;
  for (;;) {
    if (takeFile(owner) !== "busy") {
      if (app.requestSingleInstanceLock()) {
        takeFile(reachable, LOOK_MS);
        // The windows are closed: a launch from here on waits for the folder instead of being lost here.
        app.once("will-quit", () => {
          releaseFile(reachable);
          app.releaseSingleInstanceLock();
        });
        return true;
      }
      // An earlier version of the program runs, or the disk has no room for Electron's lock.
      releaseFile(owner);
      reportFullDisk();
      return false;
    }
    if (isFileHeld(reachable)) {
      if (!app.requestSingleInstanceLock()) return false;
      // The owner ended as it was being called. A process that has called another one never becomes
      // `ready` (macOS), so a fresh one waits for the folder; only once, should the owner live on unreachable.
      if (!process.argv.includes(SECOND_TRY))
        app.relaunch({ args: [...process.argv.slice(1), SECOND_TRY] });
      return false;
    }
    if (Date.now() >= until) return false;
    pause(POLL_MS);
  }
};

/**
 * Makes this process the only one on its data folder (2.8.2). Call it as soon as `userData` is
 * known and before anything is written there; `startApp` then finds it done. Answers `false`
 * when another instance has the folder: that one comes to the front, this process has written nothing
 * and is already quitting, so return at once.
 */
const claimSingleInstance = (): boolean => {
  if (ownsDataFolder()) return true;
  app.quit();
  return false;
};

/**
 * Takes the single-instance lock. Returns `false` when another instance already runs: the
 * caller must quit at once, and that instance receives this launch's command line instead.
 */
const acquireSingleInstance = (
  onSecondInstance: (launch: SecondInstance) => void
): boolean => {
  if (!ownsDataFolder()) return false;
  app.on("second-instance", (_event, argv, workingDirectory) => {
    onSecondInstance({ argv, workingDirectory });
  });
  return true;
};

/**
 * Finds the first `<scheme>://…` argument of a command line: how Windows and Linux deliver a
 * deep link. The value is untrusted and still has to be validated by the app.
 */
const findDeepLink = (
  argv: readonly string[],
  scheme: string
): string | undefined => {
  const prefix = `${scheme.toLowerCase()}://`;
  return argv.find((argument) => argument.toLowerCase().startsWith(prefix));
};

export type { SecondInstance };
export { acquireSingleInstance, claimSingleInstance, findDeepLink };
