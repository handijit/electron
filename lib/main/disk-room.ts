import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { app, dialog } from "electron";

/** Whether the data folder's disk takes not even a small file. */
const isDiskFull = (): boolean => {
  const probe = join(app.getPath("userData"), `.yer-${String(process.pid)}`);
  try {
    writeFileSync(probe, "yer", { flush: true });
    return false;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ENOSPC";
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
    dialog.showErrorBox(
      "Diskte yer kalmadı",
      `${app.getName()} açılamadı, çünkü bilgisayarın diskinde hiç yer yok. Kayıtlarınız olduğu gibi duruyor. Diskte yer açıp programı yeniden açın.`
    );
};

export { reportFullDisk };
