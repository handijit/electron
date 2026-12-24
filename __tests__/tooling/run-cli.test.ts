import { describe, expect, test, vi } from "vitest";

const calls = vi.hoisted(() => ({
  release: vi.fn(async () => undefined),
  smoke: vi.fn(async () => undefined),
  installTest: vi.fn(
    async (
      _system: unknown,
      _args: unknown,
      run: (exe: string) => Promise<void>
    ) => run("C:\\a.exe")
  ),
  checkFuses: vi.fn(),
  checkDeps: vi.fn(),
  verifyOnce: vi.fn(),
  publishChannel: vi.fn(async () => undefined),
  rollbackChannel: vi.fn(),
}));
vi.mock("../../lib/tooling/cli/channel", () => ({
  publishChannel: calls.publishChannel,
  rollbackChannel: calls.rollbackChannel,
}));
vi.mock("../../lib/tooling/cli/release", () => ({ release: calls.release }));
vi.mock("../../lib/tooling/cli/smoke", () => ({ smoke: calls.smoke }));
vi.mock("../../lib/tooling/cli/install-test", () => ({
  installTest: calls.installTest,
}));
vi.mock("../../lib/tooling/cli/check-deps", () => ({
  checkDeps: calls.checkDeps,
}));
vi.mock("../../lib/tooling/cli/verify-stamp", () => ({
  verifyOnce: calls.verifyOnce,
}));
vi.mock("../../lib/tooling/cli/check-fuses", () => ({
  checkFuses: calls.checkFuses,
}));

import { runCli } from "../../lib/tooling/cli/run-cli";
import { CommandError } from "../../lib/tooling/cli/system";
import { fakeSystem } from "../helpers/fake-system";

describe("runCli", () => {
  test("should run each command and answer 0", async () => {
    const { system } = fakeSystem();
    expect(await runCli(system, ["release", "--dry-run"])).toBe(0);
    expect(calls.release).toHaveBeenCalledWith(system, {
      dryRun: true,
      forceVerify: false,
    });
    expect(await runCli(system, ["release", "--verify"])).toBe(0);
    expect(calls.release).toHaveBeenLastCalledWith(system, {
      dryRun: false,
      forceVerify: true,
    });
    expect(await runCli(system, ["verify"])).toBe(0);
    expect(calls.verifyOnce).toHaveBeenLastCalledWith(system, {
      reuse: true,
      forceFlag: "--force",
      touches: [],
    });
    expect(
      await runCli(system, [
        "verify",
        "--touches",
        "a",
        "--touches",
        "b",
        "--touches",
      ])
    ).toBe(0);
    expect(calls.verifyOnce).toHaveBeenLastCalledWith(system, {
      reuse: true,
      forceFlag: "--force",
      touches: ["a", "b"],
    });
    expect(await runCli(system, ["verify", "--force"])).toBe(0);
    expect(calls.verifyOnce).toHaveBeenLastCalledWith(system, {
      reuse: false,
      forceFlag: "--force",
      touches: [],
    });
    expect(await runCli(system, ["smoke"])).toBe(0);
    expect(calls.smoke).toHaveBeenLastCalledWith(system, {});
    expect(await runCli(system, ["smoke", "--app", "/A"])).toBe(0);
    expect(calls.smoke).toHaveBeenLastCalledWith(system, { app: "/A" });
    expect(await runCli(system, ["smoke", "--app", "/A", "--activation"])).toBe(
      0
    );
    expect(calls.smoke).toHaveBeenLastCalledWith(system, {
      app: "/A",
      activation: true,
    });
    expect(await runCli(system, ["install-test", "a", "b"])).toBe(0);
    expect(calls.smoke).toHaveBeenLastCalledWith(system, {
      app: "C:\\a.exe",
      isolate: false,
    });
    expect(await runCli(system, ["check-fuses", "A.app"])).toBe(0);
    expect(calls.checkFuses).toHaveBeenCalledWith(system, ["A.app"]);
    expect(await runCli(system, ["check-deps"])).toBe(0);
    expect(calls.checkDeps).toHaveBeenCalledWith(system);
  });

  test("should publish and take back the channel", async () => {
    const { system, errors } = fakeSystem();
    expect(await runCli(system, ["publish-channel"])).toBe(0);
    expect(calls.publishChannel).toHaveBeenLastCalledWith(system, {});
    await runCli(system, ["publish-channel", "--version", "1.2.0"]);
    expect(calls.publishChannel).toHaveBeenLastCalledWith(system, {
      version: "1.2.0",
    });
    expect(await runCli(system, ["rollback-channel", "--to", "1.1.0"])).toBe(0);
    expect(calls.rollbackChannel).toHaveBeenCalledWith(system, { to: "1.1.0" });
    expect(await runCli(system, ["rollback-channel"])).toBe(1);
    expect(errors).toEqual(["x --to names the version to go back to"]);
  });

  test("should print the usage for an unknown command", async () => {
    const { system, errors } = fakeSystem();
    expect(await runCli(system, [])).toBe(2);
    expect(errors[0]).toMatch(/^usage: handijit-desktop/);
  });

  test("should print a command's failure and answer 1", async () => {
    const { system, errors } = fakeSystem();
    calls.release.mockRejectedValueOnce(new CommandError("stopped"));
    expect(await runCli(system, ["release"])).toBe(1);
    const bug = new Error("bug");
    calls.release.mockRejectedValueOnce(bug);
    expect(await runCli(system, ["release"])).toBe(1);
    const stackless = new Error("no stack");
    stackless.stack = undefined;
    calls.release.mockRejectedValueOnce(stackless);
    await runCli(system, ["release"]);
    calls.release.mockRejectedValueOnce("text");
    await runCli(system, ["release"]);
    expect(errors[0]).toBe("x stopped");
    expect(errors[1]).toContain("Error: bug");
    expect(errors.slice(2)).toEqual(["x no stack", "x text"]);
  });
});
