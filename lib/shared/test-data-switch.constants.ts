/**
 * The command line switch a local build's test hook reads (`applyTestDataSwitch`): the data
 * lives under the given folder instead of the user's, so a smoke or e2e test never touches real
 * data. A production build compiles the hook out.
 */
const TEST_DATA_SWITCH = "handijit-app-data";

export default TEST_DATA_SWITCH;
