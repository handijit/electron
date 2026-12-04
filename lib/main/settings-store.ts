import { readdir, readFile, rename, rm } from "node:fs/promises";
import { join } from "node:path";

import { app } from "electron";
import type { ZodType } from "zod";

import type { Unsubscribe } from "../types";
import writeFileAtomic from "./atomic-write.helper";

type SettingsStoreOptions<T extends Record<string, unknown>> = {
  /** Schema of the whole file. Every key needs a default: `schema.parse({})` is the first-run value. */
  schema: ZodType<T>;
  /** Folder of the file. Default: `app.getPath("userData")`. */
  directory?: string;
  /** Name of the file. Default: `settings.json`. */
  fileName?: string;
  /**
   * Called when the file was corrupt and the defaults are used. `backupPath` is where the file
   * was set aside, or `null` when it could not be moved (the next write replaces it).
   */
  onCorrupt?: (backupPath: string | null, reason: unknown) => void;
  /**
   * The longest a quit waits for the writes still running, in milliseconds. The store holds `will-quit` until
   * its last write is on disk: a window that saves its state while it closes would otherwise end mid-write.
   * A stuck disk never keeps the program open longer than this. `0` turns the hold off. Default: `3000`.
   */
  quitFlushTimeoutMs?: number;
};

/** Validated settings kept in one small JSON file. */
type SettingsStore<T extends Record<string, unknown>> = {
  /** Absolute path of the file. */
  readonly path: string;
  /** The current settings. The object is frozen; `set` replaces it. */
  readonly get: () => Readonly<T>;
  /** Merges a patch, validates the result, writes it atomically and resolves with it. */
  readonly set: (patch: Partial<T>) => Promise<Readonly<T>>;
  /** Writes the defaults back. */
  readonly reset: () => Promise<Readonly<T>>;
  /** Resolves when every write asked so far is done (written or failed). */
  readonly flush: () => Promise<void>;
  /** Listens to changes. Returns the function that stops listening. */
  readonly onChange: (
    listener: (next: Readonly<T>, previous: Readonly<T>) => void
  ) => Unsubscribe;
};

const DEFAULT_QUIT_FLUSH_TIMEOUT_MS = 3000;

const isMissingFile = (error: unknown): boolean =>
  (error as NodeJS.ErrnoException | null)?.code === "ENOENT";

const escapeRegExp = (text: string): string =>
  text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Removes the temporary files of this file's atomic writes (`<name>.<pid>.<n>.tmp`) that an earlier run left
 * when it was killed mid-write. A file of this process is kept: it may belong to a write that is running. Runs
 * before the store's first write, inside the single-instance lock `startApp` takes.
 */
const removeStaleTempFiles = async (
  directory: string,
  fileName: string
): Promise<void> => {
  const pattern = new RegExp(
    `^${escapeRegExp(fileName)}\\.(\\d+)\\.\\d+\\.tmp$`
  );
  const names = await readdir(directory).catch((): string[] => []);
  await Promise.all(
    names
      .filter((name) => {
        const pid = pattern.exec(name)?.[1];
        return pid !== undefined && Number(pid) !== process.pid;
      })
      .map((name) =>
        rm(join(directory, name), { force: true }).catch(() => undefined)
      )
  );
};

/**
 * Opens the settings file. A missing file means first run. A file that is not JSON, or that
 * the schema refuses, is renamed to `<name>.corrupt-<time>` and the defaults are used: the
 * app starts, and the old file is still there for support. Temporary files a killed run left are removed, and
 * a quit waits (bounded) for the writes still running.
 */
const createSettingsStore = async <T extends Record<string, unknown>>({
  schema,
  directory = app.getPath("userData"),
  fileName = "settings.json",
  onCorrupt,
  quitFlushTimeoutMs = DEFAULT_QUIT_FLUSH_TIMEOUT_MS,
}: SettingsStoreOptions<T>): Promise<SettingsStore<T>> => {
  const path = join(directory, fileName);
  const defaults = schema.safeParse({});
  if (!defaults.success) {
    throw new TypeError(
      `createSettingsStore: the schema must accept {} (give every key a default): ${defaults.error.message}`
    );
  }
  const freeze = (value: T): Readonly<T> => Object.freeze({ ...value });

  await removeStaleTempFiles(directory, fileName);

  let current = freeze(defaults.data);
  let raw: string | undefined;
  try {
    raw = await readFile(path, "utf8");
  } catch (error) {
    if (!isMissingFile(error)) throw error;
  }

  if (raw !== undefined) {
    try {
      current = freeze(schema.parse(JSON.parse(raw)));
    } catch (reason) {
      const backupPath = `${path}.corrupt-${Date.now()}`;
      // A file that cannot be moved aside must not stop the app from starting either.
      const isMoved = await rename(path, backupPath).then(
        () => true,
        () => false
      );
      onCorrupt?.(isMoved ? backupPath : null, reason);
    }
  }

  const listeners = new Set<
    (next: Readonly<T>, previous: Readonly<T>) => void
  >();
  // Writes run one after another, so two quick `set` calls cannot interleave their files.
  let queue: Promise<unknown> = Promise.resolve();
  let pendingWrites = 0;

  const flush = async (): Promise<void> => {
    // A write asked while waiting joins the queue; wait until it stops growing.
    let last: Promise<unknown>;
    do {
      last = queue;
      await last;
    } while (last !== queue);
  };

  if (quitFlushTimeoutMs > 0) {
    let isHolding = false;
    let isReleased = false;
    app.on("will-quit", (event) => {
      if (pendingWrites === 0 || isReleased) return;
      event.preventDefault();
      if (isHolding) return;
      isHolding = true;
      let timer: NodeJS.Timeout | undefined;
      const limit = new Promise<void>((done) => {
        timer = setTimeout(done, quitFlushTimeoutMs);
      });
      void Promise.race([flush(), limit]).then(() => {
        clearTimeout(timer);
        // A write past the limit is given up on, so the quit asked here is not held again. Asked on a later
        // turn, as the log flush in `startApp` does: a quit asked inside this one would be undone.
        isReleased = true;
        setImmediate(() => app.quit());
      });
    });
  }

  const replace = (build: () => T): Promise<Readonly<T>> => {
    pendingWrites += 1;
    const task = queue.then(async () => {
      const next = freeze(schema.parse(build()));
      await writeFileAtomic(path, `${JSON.stringify(next, null, 2)}\n`);
      const previous = current;
      current = next;
      // Every listener hears the change; the first one that throws fails the call afterwards.
      const failures: unknown[] = [];
      for (const listener of [...listeners]) {
        try {
          listener(next, previous);
        } catch (error) {
          failures.push(error);
        }
      }
      if (failures.length > 0) throw failures[0];
      return next;
    });
    queue = task
      .catch(() => undefined)
      .finally(() => {
        pendingWrites -= 1;
      });
    return task;
  };

  return {
    path,
    get: () => current,
    set: (patch) => replace(() => ({ ...current, ...patch })),
    reset: () => replace(() => defaults.data),
    flush,
    onChange: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
};

export type { SettingsStore, SettingsStoreOptions };
export default createSettingsStore;
