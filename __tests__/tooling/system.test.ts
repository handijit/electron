import { describe, expect, test } from "vitest";

import { CommandError, runOrFail } from "../../lib/tooling/cli/system";
import { fakeSystem } from "../helpers/fake-system";

describe("runOrFail", () => {
  test("should answer a command that exits with 0", () => {
    const { system } = fakeSystem({ run: () => ({ stdout: "ok" }) });
    expect(runOrFail(system, "git", ["status"]).stdout).toBe("ok");
  });

  test("should fail with the command's name and exit code", () => {
    const { system, errors } = fakeSystem({
      run: () => ({ status: null, stderr: "" }),
    });
    expect(() => runOrFail(system, "tool", [], { quiet: true })).toThrow(
      new CommandError("tool  failed (exit null)")
    );
    expect(errors).toEqual([]);
  });
});
