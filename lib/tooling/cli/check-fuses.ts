import { dirname, join } from "node:path";

import { wrongFuses } from "../fuses";
import { fail } from "./system";
import type { System } from "./system";

/**
 * Reads the fuses of packaged programs back (electron-builder's own `@electron/fuses`, started
 * with Node: no shell, so paths with spaces work on Windows) and compares them with
 * ELECTRON_APP section 12. Any difference fails.
 */
const checkFuses = (system: System, apps: readonly string[]): void => {
  if (apps.length === 0)
    fail("usage: handijit-desktop check-fuses <app or exe>…");
  const bin = join(
    dirname(
      system.resolve(
        "@electron/fuses/package.json",
        system.resolve("electron-builder")
      )
    ),
    "dist",
    "bin.js"
  );
  const problems: string[] = [];
  for (const app of apps) {
    const result = system.run(system.execPath, [bin, "read", "--app", app], {
      quiet: true,
    });
    const out = `${result.stdout}${result.stderr}`;
    const wrong = wrongFuses(out);
    if (result.status !== 0 || wrong.length > 0)
      problems.push(`fuses: ${app}: ${wrong.join(", ") || out.trim()}`);
    else system.log(`fuses: ${app}: as expected`);
  }
  if (problems.length > 0) fail(problems.join("\n"));
};

export { checkFuses };
