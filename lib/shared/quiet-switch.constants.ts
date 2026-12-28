/**
 * The command line switch of a start nobody is meant to see (`startApp`): the windows open fully
 * transparent, without the focus, and let every click through, so a smoke test leaves the screen to the
 * person who works on it. It holds in a production build too: it changes how the windows are shown
 * and nothing else.
 */
const QUIET_SWITCH = "handijit-quiet";

export default QUIET_SWITCH;
