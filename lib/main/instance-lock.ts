import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";

/** `taken`: ours until the process ends. `busy`: another process has it. `unknown`: the disk takes no lock. */
type LockState = "taken" | "busy" | "unknown";

/** SQLite's "database is locked"; the byte above it only says more about it. */
const SQLITE_BUSY = 5;

const isBusy = (error: unknown): boolean =>
  ((error as { errcode?: number }).errcode ?? 0) % 256 === SQLITE_BUSY;

// Held for the life of the process: a connection that is collected gives its lock back.
const held = new Map<string, DatabaseSync>();

/**
 * Takes a file as this process's own, waiting up to `waitMs` for another to leave it. The lock is
 * the operating system's (SQLite's, on an empty file: `fcntl`, on Windows `LockFileEx`), so it goes with
 * the process however that ends, and a file a crash left behind holds nobody back.
 */
const takeFile = (file: string, waitMs = 0): LockState => {
  if (held.has(file)) return "taken";
  let db: DatabaseSync | undefined;
  try {
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    db = new DatabaseSync(file, { timeout: waitMs });
    // No journal file beside it: nothing is ever written.
    db.exec("PRAGMA journal_mode = MEMORY; BEGIN EXCLUSIVE");
    held.set(file, db);
    return "taken";
  } catch (error) {
    db?.close();
    return isBusy(error) ? "busy" : "unknown";
  }
};

/**
 * Whether another process holds the file. Only looks: two processes that try to take a file at the same moment
 * can both find it busy with nobody holding it, while those that look never stand in each other's way.
 */
const isFileHeld = (file: string): boolean => {
  let db: DatabaseSync | undefined;
  try {
    db = new DatabaseSync(file, { readOnly: true, timeout: 0 });
    db.exec("SELECT 1 FROM sqlite_schema");
    return false;
  } catch (error) {
    return isBusy(error);
  } finally {
    db?.close();
  }
};

/**
 * Runs `work` while no other process can take the file, along with any number of others doing the same; undefined,
 * without running it, when one has taken it. A disk without locks, or a file nobody made yet, stands in no way.
 */
const whileFree = <T>(file: string, work: () => T): T | undefined => {
  let db: DatabaseSync | undefined;
  try {
    db = new DatabaseSync(file, { readOnly: true, timeout: 0 });
    // The read lock stays until the connection is closed.
    db.exec("BEGIN; SELECT 1 FROM sqlite_schema");
  } catch (error) {
    if (isBusy(error)) {
      db?.close();
      return undefined;
    }
  }
  try {
    return work();
  } finally {
    db?.close();
  }
};

/** Whether this process has the file. */
const isFileOurs = (file: string): boolean => held.has(file);

const releaseFile = (file: string): void => {
  held.get(file)?.close();
  held.delete(file);
};

export { isFileHeld, isFileOurs, releaseFile, takeFile, whileFree };
