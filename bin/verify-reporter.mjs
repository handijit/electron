// Playwright's reporter of `handijit-desktop verify`: one line for every finished test, written at
// once, so that what passed is known even when the run is cut.
import { appendFileSync } from "node:fs";

export default class VerifyReporter {
  onTestEnd(test, result) {
    // The root suite and the project come first; the file, the describes and the title follow.
    const id = test.titlePath().slice(2).join(" › ");
    appendFileSync(
      process.env.HANDIJIT_VERIFY_RESULTS,
      `${JSON.stringify({ id, isPassed: result.status === "passed" })}\n`
    );
  }

  printsToStdio() {
    return false;
  }
}
