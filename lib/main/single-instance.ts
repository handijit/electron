import { join } from "node:path";

import { app } from "electron";

import { reportFullDisk } from "./disk-room";
import {
  isFileHeld,
  isFileOurs,
  releaseFile,
  takeFile,
  whileFree,
} from "./instance-lock";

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
/** How long a process that is ending waits for a launch that is calling it. */
const CALL_MS = 5_000;
/** On the command line of a launch that started itself again. */
const SECOND_TRY = "--instance-second-try";

/** Nothing else may run meanwhile: a turn of the loop could reach `ready` before the schemes are registered. */
const pause = (ms: number): void => {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
};

/**
 * Lets the process end only while no launch is calling it: Electron ends one that is being called with a
 * crash (SIGTRAP). The windows are closed by then. A launch from here on waits for the folder, and the quit waits
 * for a call under way, which needs this process's answer.
 */
const endWithoutCalls = (reachable: string, calls: string): void => {
  let until: number | undefined;
  app.on("will-quit", (event) => {
    releaseFile(reachable);
    until ??= Date.now() + CALL_MS;
    // Kept to the end, so no call can begin either.
    if (takeFile(calls) !== "busy" || Date.now() >= until) return;
    event.preventDefault();
    setTimeout(() => app.quit(), POLL_MS);
  });
};

/**
 * Whether the data folder is this process's. Electron's own lock does not settle it: two launches at the
 * same moment were both given it (macOS, 18 of 45 pairs). So a file in the folder says whose it is,
 * and Electron's lock only carries a second launch over to the first. That one is asked for once the
 * owner has it, which a second file says; a launch that finds the owner gone meanwhile takes its place.
 *
 * A process whose request has met another process never becomes `ready` (macOS), whatever it was answered. A
 * new owner must therefore meet nobody: a third file keeps it waiting until the last call to the owner
 * before it is over.
 */
const ownsDataFolder = (): boolean => {
  const folder = app.getPath("userData");
  const owner = join(folder, "instance.lock");
  const calls = join(folder, "instance.call");
  const reachable = join(folder, "instance.ready");
  // Asked again by `startApp`: waiting for a launch that waits for this process's answer would hold both.
  if (isFileOurs(owner)) return true;

  /** Calls the owner, once it can be called: `answered`, `missed` when it crashed meanwhile. */
  const call = (): "answered" | "missed" | undefined => {
    if (!isFileHeld(reachable)) return undefined;
    if (!app.requestSingleInstanceLock()) return "answered";
    // Not for this process, which is of no use any more.
    app.releaseSingleInstanceLock();
    return "missed";
  };

  const until = Date.now() + PATIENCE_MS;
  for (;;) {
    if (takeFile(owner) !== "busy") {
      takeFile(calls, PATIENCE_MS);
      const isGiven = app.requestSingleInstanceLock();
      if (isGiven) takeFile(reachable, LOOK_MS);
      releaseFile(calls);
      if (isGiven) {
        endWithoutCalls(reachable, calls);
        return true;
      }
      // An earlier version of the program runs, or the disk has no room for Electron's lock.
      releaseFile(owner);
      reportFullDisk();
      return false;
    }
    const answer = whileFree(calls, call);
    // Only once, should the owner live on unreachable.
    if (answer === "missed" && !process.argv.includes(SECOND_TRY))
      app.relaunch({ args: [...process.argv.slice(1), SECOND_TRY] });
    if (answer !== undefined || Date.now() >= until) return false;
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
/**
 * Starts the program again once this process has ended, as it was started; `link` in place of the deep link
 * that may have started it.
 */
const relaunchAfterEnd = (scheme?: string, link?: string): void => {
  const args = process.argv.slice(1);
  const first = scheme === undefined ? undefined : findDeepLink(args, scheme);
  app.relaunch({
    args: [
      ...args.filter((each) => each !== SECOND_TRY && each !== first),
      ...(link === undefined ? [] : [link]),
    ],
  });
};

export {
  acquireSingleInstance,
  claimSingleInstance,
  findDeepLink,
  relaunchAfterEnd,
};
