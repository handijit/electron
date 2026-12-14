import { app } from "electron";

import TEST_DATA_SWITCH from "../shared/test-data-switch.constants";

/**
 * A local build's test hook (ELECTRON_APP section 16): with `--handijit-app-data=<folder>` the
 * program keeps its data under that folder instead of the user's, so the smoke and e2e tests
 * never touch real data. Call it first thing in main, before anything reads a path; `enabled`
 * comes from the build target (`testHooks`), so a production build ignores the switch. Answers
 * whether the folder was moved.
 */
const applyTestDataSwitch = (enabled: boolean): boolean => {
  if (!enabled || !app.commandLine.hasSwitch(TEST_DATA_SWITCH)) return false;
  const folder = app.commandLine.getSwitchValue(TEST_DATA_SWITCH);
  if (folder === "") return false;
  app.setPath("appData", folder);
  return true;
};

export default applyTestDataSwitch;
