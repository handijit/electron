import { spawn } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

vi.mock(
  "electron",
  async () => (await import("../helpers/core-electron")).fakeElectron
);

import {
  isFileHeld,
  releaseFile,
  takeFile,
  whileFree,
} from "../../lib/main/instance-lock";
import {
  acquireSingleInstance,
  claimSingleInstance,
  findDeepLink,
} from "../../lib/main/single-instance";
import { fakeElectron, paths, resetElectron } from "../helpers/core-electron";

const { app } = fakeElectron;
const argv = process.argv;
let root: string;
let owner: string;
let reachable: string;
const others: DatabaseSync[] = [];

/** Another process on the file: a second connection is refused just as one of another process is. */
const holdElsewhere = (file: string): DatabaseSync => {
  const db = new DatabaseSync(file);
  db.exec("BEGIN EXCLUSIVE");
  others.push(db);
  return db;
};

beforeEach(() => {
  resetElectron();
  root = mkdtempSync(join(tmpdir(), "single-instance-"));
  paths.userData = root;
  owner = join(root, "instance.lock");
  reachable = join(root, "instance.ready");
});

afterEach(() => {
  process.argv = argv;
  vi.useRealTimers();
  for (const file of [owner, reachable, join(root, "instance.call")])
    releaseFile(file);
  for (const db of others.splice(0)) if (db.isOpen) db.close();
  rmSync(root, { recursive: true, force: true });
});

describe("the files that say whose the data folder is", () => {
  test("2.8.2: should be taken once, in a folder that may not exist yet, and leave nothing beside them", () => {
    const file = join(root, "new", "instance.lock");
    expect(takeFile(file)).toBe("taken");
    expect(takeFile(file)).toBe("taken");
    expect(existsSync(`${file}-journal`)).toBe(false);
    expect(isFileHeld(file)).toBe(true);
    releaseFile(file);
    expect(isFileHeld(file)).toBe(false);
  });

  test("2.8.2: should be busy while another has them; looking creates nothing", () => {
    expect(isFileHeld(owner)).toBe(false);
    expect(existsSync(owner)).toBe(false);
    holdElsewhere(owner);
    expect(takeFile(owner)).toBe("busy");
    expect(isFileHeld(owner)).toBe(true);
  });

  test("2.8.2: should not take part where the disk takes no lock", () => {
    writeFileSync(join(root, "file"), "");
    expect(takeFile(join(root, "file", "instance.lock"))).toBe("unknown");
    // A damaged file is no process.
    writeFileSync(
      owner,
      "not a database, and longer than its header".repeat(9)
    );
    expect(takeFile(owner)).toBe("unknown");
    expect(isFileHeld(owner)).toBe(false);
  });

  test("2.8.2: should be free again when their process crashed", async () => {
    const child = spawn(
      process.execPath,
      [
        "-e",
        `const { DatabaseSync } = require("node:sqlite");
         globalThis.db = new DatabaseSync(process.argv[1]);
         db.exec("BEGIN EXCLUSIVE");
         console.log("held");
         setInterval(() => {}, 1000);`,
        owner,
      ],
      { stdio: ["ignore", "pipe", "ignore"] }
    );
    await new Promise((done) => child.stdout.once("data", done));
    expect(takeFile(owner)).toBe("busy");
    const ended = new Promise((done) => child.once("exit", done));
    child.kill("SIGKILL");
    await ended;
    expect(existsSync(owner)).toBe(true);
    expect(takeFile(owner)).toBe("taken");
  });
});

describe("calls to the owner (2.8.3)", () => {
  test("should keep a new owner waiting until they are over, and not begin under one", () => {
    const calls = join(root, "instance.call");
    // Nobody made the file yet.
    expect(whileFree(calls, () => "called")).toBe("called");
    expect(existsSync(calls)).toBe(false);
    expect(takeFile(calls)).toBe("taken");
    releaseFile(calls);
    const during = whileFree(calls, () => [
      takeFile(calls),
      // Another caller stands in nobody's way.
      whileFree(calls, () => "too"),
    ]);
    expect(during).toEqual(["busy", "too"]);
    expect(takeFile(calls)).toBe("taken");
    releaseFile(calls);
    holdElsewhere(calls);
    const work = vi.fn();
    expect(whileFree(calls, work)).toBeUndefined();
    expect(work).not.toHaveBeenCalled();
  });

  test("should ask Electron with no call under way, and never twice in the owner", () => {
    const calls = join(root, "instance.call");
    app.requestSingleInstanceLock.mockImplementation(() => {
      expect(isFileHeld(calls)).toBe(true);
      expect(isFileHeld(reachable)).toBe(false);
      return true;
    });
    expect(claimSingleInstance()).toBe(true);
    expect(isFileHeld(calls)).toBe(false);
    // `startApp`: a launch that waits for this process's answer would wait for ever.
    expect(acquireSingleInstance(vi.fn())).toBe(true);
    expect(app.requestSingleInstanceLock).toHaveBeenCalledOnce();
  });

  test("should be over before the owner ends, which answers meanwhile", () => {
    vi.useFakeTimers();
    claimSingleInstance();
    const call = new DatabaseSync(join(root, "instance.call"));
    others.push(call);
    call.exec("BEGIN; SELECT 1 FROM sqlite_schema");
    const event = { preventDefault: vi.fn() };
    app.emit("will-quit", event);
    expect(event.preventDefault).toHaveBeenCalledTimes(1);
    expect(app.quit).not.toHaveBeenCalled();
    vi.advanceTimersByTime(50);
    expect(app.quit).toHaveBeenCalledTimes(1);
    call.close();
    app.emit("will-quit", event);
    expect(event.preventDefault).toHaveBeenCalledTimes(1);
  });

  test("should not hold the owner's end for ever", () => {
    vi.useFakeTimers();
    claimSingleInstance();
    const call = new DatabaseSync(join(root, "instance.call"));
    others.push(call);
    call.exec("BEGIN; SELECT 1 FROM sqlite_schema");
    const event = { preventDefault: vi.fn() };
    app.emit("will-quit", event);
    vi.advanceTimersByTime(5_000);
    app.emit("will-quit", event);
    expect(event.preventDefault).toHaveBeenCalledTimes(1);
  });

  test("should give up Electron's lock when it falls to a call the owner missed", () => {
    holdElsewhere(owner);
    holdElsewhere(reachable);
    expect(claimSingleInstance()).toBe(false);
    expect(app.releaseSingleInstanceLock).toHaveBeenCalledOnce();
    expect(app.relaunch).toHaveBeenCalledOnce();
  });
});

describe("claimSingleInstance", () => {
  test("2.8.2: should take the folder; startApp then finds it done", () => {
    expect(claimSingleInstance()).toBe(true);
    expect(isFileHeld(owner)).toBe(true);
    expect(isFileHeld(reachable)).toBe(true);
    expect(acquireSingleInstance(vi.fn())).toBe(true);
    expect(app.quit).not.toHaveBeenCalled();
  });

  test("2.8.2: should call the owner and quit, even when Electron would give its lock", () => {
    holdElsewhere(owner);
    holdElsewhere(reachable);
    app.requestSingleInstanceLock.mockReturnValue(false);
    expect(claimSingleInstance()).toBe(false);
    expect(app.requestSingleInstanceLock).toHaveBeenCalledOnce();
    expect(app.relaunch).not.toHaveBeenCalled();
    expect(app.quit).toHaveBeenCalledOnce();
  });

  test("2.8.2: should start itself again, once, when the owner ended as it was called", () => {
    holdElsewhere(owner);
    holdElsewhere(reachable);
    process.argv = ["app", "my-notes://open/1"];
    expect(claimSingleInstance()).toBe(false);
    expect(app.relaunch).toHaveBeenCalledExactlyOnceWith({
      args: ["my-notes://open/1", "--instance-second-try"],
    });
    process.argv = ["app", "--instance-second-try"];
    expect(claimSingleInstance()).toBe(false);
    expect(app.relaunch).toHaveBeenCalledOnce();
    expect(app.quit).toHaveBeenCalledTimes(2);
  });

  test("2.8.2: should wait for an owner that is starting or ending, without calling it", () => {
    const other = holdElsewhere(owner);
    const now = vi.spyOn(Date, "now");
    let looks = 0;
    now.mockImplementation(() => {
      looks += 1;
      if (looks === 3) other.close();
      return looks;
    });
    expect(claimSingleInstance()).toBe(true);
    expect(looks).toBe(3);
    expect(app.requestSingleInstanceLock).toHaveBeenCalledOnce();
  });

  test("2.8.2: should give way when the owner never answers", () => {
    holdElsewhere(owner);
    let time = 0;
    vi.spyOn(Date, "now").mockImplementation(() => (time += 10_000));
    expect(claimSingleInstance()).toBe(false);
    expect(app.requestSingleInstanceLock).not.toHaveBeenCalled();
    expect(app.quit).toHaveBeenCalledOnce();
  });

  test("2.8.2: should go by Electron's lock alone where the disk takes none", () => {
    // A network drive without locks, a file that cannot be opened: neither is another process.
    for (const file of [owner, reachable]) mkdirSync(file);
    expect(takeFile(owner)).toBe("unknown");
    expect(acquireSingleInstance(vi.fn())).toBe(true);
    expect(claimSingleInstance()).toBe(true);
    expect(app.quit).not.toHaveBeenCalled();
    app.requestSingleInstanceLock.mockReturnValue(false);
    expect(claimSingleInstance()).toBe(false);
    expect(app.quit).toHaveBeenCalledOnce();
    expect(app.relaunch).not.toHaveBeenCalled();
  });

  test("2.8.2: should give the folder back when an earlier version of the program runs", () => {
    app.requestSingleInstanceLock.mockReturnValue(false);
    expect(claimSingleInstance()).toBe(false);
    expect(isFileHeld(owner)).toBe(false);
  });

  test("2.8.2: should not be called any more once the windows are closed, but keep the folder", () => {
    claimSingleInstance();
    const event = { preventDefault: vi.fn() };
    app.emit("will-quit", event);
    expect(event.preventDefault).not.toHaveBeenCalled();
    // Nobody can call it any more, however long its end takes.
    expect(isFileHeld(join(root, "instance.call"))).toBe(true);
    expect(isFileHeld(reachable)).toBe(false);
    expect(isFileHeld(owner)).toBe(true);
    // 2.8.3: given back while a launch is calling, Electron's lock ends the process.
    expect(app.releaseSingleInstanceLock).not.toHaveBeenCalled();
  });
});

describe("acquireSingleInstance", () => {
  test("should hand a second launch's command line to the running instance", () => {
    const onSecondInstance = vi.fn();
    expect(acquireSingleInstance(onSecondInstance)).toBe(true);
    fakeElectron.app.emit(
      "second-instance",
      {},
      ["app", "my-notes://open/1"],
      "/home"
    );
    expect(onSecondInstance).toHaveBeenCalledWith({
      argv: ["app", "my-notes://open/1"],
      workingDirectory: "/home",
    });
  });

  test("should answer false and listen to nothing when another instance runs", () => {
    fakeElectron.app.requestSingleInstanceLock.mockReturnValue(false);
    expect(acquireSingleInstance(vi.fn())).toBe(false);
    expect(fakeElectron.app.listenerCount("second-instance")).toBe(0);
  });
});

describe("findDeepLink", () => {
  test("should find the first link of the scheme, in any case", () => {
    expect(
      findDeepLink(
        ["app.exe", "--flag", "My-Notes://open/1", "my-notes://open/2"],
        "my-notes"
      )
    ).toBe("My-Notes://open/1");
  });

  test("should find nothing on a command line without one", () => {
    expect(findDeepLink(["app.exe", "my-notes:open"], "my-notes")).toBe(
      undefined
    );
  });
});
