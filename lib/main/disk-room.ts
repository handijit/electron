import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { app, dialog } from "electron";

/** Whether an error, or what caused it, is a disk without room. */
const isFullDisk = (error: unknown): boolean =>
  error instanceof Error &&
  ((error as NodeJS.ErrnoException).code === "ENOSPC" ||
    isFullDisk(error.cause));

const fullDiskText = (name: string): string =>
  `${name} açılamadı, çünkü bilgisayarın diskinde hiç yer yok. Kayıtlarınız olduğu gibi duruyor. Diskte yer açıp programı yeniden açın.`;

/** Whether the data folder's disk takes not even a small file. */
const isDiskFull = (): boolean => {
  const probe = join(app.getPath("userData"), `.yer-${String(process.pid)}`);
  try {
    writeFileSync(probe, "yer", { flush: true });
    return false;
  } catch (error) {
    return isFullDisk(error);
  } finally {
    rmSync(probe, { force: true });
  }
};

/**
 * Tells the user why the program does not open on a full disk: Chromium cannot write its
 * single-instance lock there and answers as if another instance ran, so the app would end without a word.
 */
const reportFullDisk = (): void => {
  if (isDiskFull())
    dialog.showErrorBox("Diskte yer kalmadı", fullDiskText(app.getName()));
};

export { fullDiskText, isFullDisk, reportFullDisk };
