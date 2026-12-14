import { describe, expect, test } from "vitest";

import { checkFuses } from "../../lib/tooling/cli/check-fuses";
import { EXPECTED_FUSE_STATES } from "../../lib/tooling/fuses";
import { fakeSystem } from "../helpers/fake-system";

const RIGHT = Object.entries(EXPECTED_FUSE_STATES)
  .map(([fuse, state]) => `${fuse} is ${state}`)
  .join("\n");

describe("checkFuses", () => {
  test("should read each program with electron-builder's own fuses tool", () => {
    const { system, runs, logs } = fakeSystem({
      run: () => ({ stdout: RIGHT }),
    });
    checkFuses(system, ["A.app", "B.exe"]);
    expect(runs[0]).toEqual({
      command: "/node",
      args: [
        "/p/node_modules/@electron/fuses/dist/bin.js",
        "read",
        "--app",
        "A.app",
      ],
      options: { quiet: true },
    });
    expect(logs).toEqual([
      "fuses: A.app: as expected",
      "fuses: B.exe: as expected",
    ]);
  });

  test("should fail on a wrong fuse or a failed read", () => {
    const wrong = fakeSystem({
      run: ({ args }) =>
        args[3] === "A.app"
          ? {
              stdout: RIGHT.replace(
                "RunAsNode is Disabled",
                "RunAsNode is Enabled"
              ),
            }
          : { status: 1, stdout: RIGHT, stderr: " cannot read " },
    });
    expect(() => checkFuses(wrong.system, ["A.app", "B.exe"])).toThrow(
      "fuses: A.app: RunAsNode not Disabled\nfuses: B.exe: " +
        `${RIGHT} cannot read`
    );
  });

  test("should ask for at least one program", () => {
    expect(() => checkFuses(fakeSystem().system, [])).toThrow(/usage/);
  });
});
