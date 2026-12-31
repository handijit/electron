import { app, dialog } from "electron";

import QUIET_SWITCH from "../shared/quiet-switch.constants";
import { fullDiskText, isFullDisk } from "./disk-room";
import createLogger from "./logger";

/** Keeps the reason where support looks for it; a start that failed may have no log folder. */
const keepReason = async (error: unknown): Promise<void> => {
  try {
    const logger = createLogger({ mirrorToConsole: false });
    logger.error("The program could not start", { error });
    await logger.flush();
  } catch {
    // The reason is on stderr already.
  }
};

/**
 * What a program does when it could not start, for the end of its main process's entry:
 * `startProgram({ … }).catch(endFailedStart(PRODUCT_NAME))`. The user reads what to do, never the error itself, which
 * goes to the main log and to stderr; then the program ends with 1. In a quiet start (`--handijit-quiet`) no box
 * opens over the work of the person at the computer.
 */
const endFailedStart =
  (name: string) =>
  async (error: unknown): Promise<void> => {
    process.stderr.write(`The program could not start: ${String(error)}\n`);
    await keepReason(error);
    if (!app.commandLine.hasSwitch(QUIET_SWITCH)) {
      if (isFullDisk(error))
        dialog.showErrorBox("Diskte yer kalmadı", fullDiskText(name));
      else
        dialog.showErrorBox(
          `${name} açılamadı`,
          "Bilgisayarı yeniden başlatıp programı yeniden açın. Yine açılmazsa Han Dijit'e haber verin."
        );
    }
    app.exit(1);
  };

export default endFailedStart;
