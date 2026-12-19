import { describe, expect, test } from "vitest";

import {
  ensureSshKeepalive,
  KEEPALIVE_COMMAND,
} from "../../lib/tooling/cli/ssh-keepalive";
import { fakeSystem } from "../helpers/fake-system";

/** A repository whose origin and local core.sshCommand answer as given. */
const repo = ({
  origin,
  sshCommand,
  setStatus = 0,
}: {
  origin?: string;
  sshCommand?: string;
  setStatus?: number;
}) => {
  const fake = fakeSystem({
    run: (call) => {
      if (call.args[0] === "remote")
        return origin === undefined
          ? { status: 2 }
          : { stdout: `${origin}\n` };
      if (call.args.includes("--get"))
        return sshCommand === undefined
          ? { status: 1 }
          : { stdout: `${sshCommand}\n` };
      return { status: setStatus };
    },
  });
  const sets = () =>
    fake.runs.filter(
      (call) => call.args[0] === "config" && !call.args.includes("--get")
    );
  return { ...fake, sets };
};

describe("ensureSshKeepalive", () => {
  test("should set keepalives once on an ssh origin", () => {
    for (const origin of [
      "git@github.com:handijit/oto-servis.git",
      "ssh://git@github.com/handijit/oto-servis.git",
    ]) {
      const { system, sets, logs } = repo({ origin });
      ensureSshKeepalive(system);
      expect(sets().map((call) => call.args)).toEqual([
        ["config", "--local", "core.sshCommand", KEEPALIVE_COMMAND],
      ]);
      expect(logs.at(-1)).toMatch(/ssh keepalives set/);
    }
  });

  test("should leave an owner's value, an https origin and no origin alone", () => {
    for (const setup of [
      { origin: "git@github.com:a/b.git", sshCommand: "ssh -i ~/.ssh/k" },
      { origin: "https://github.com/a/b.git" },
      {},
    ]) {
      const { system, sets, logs } = repo(setup);
      ensureSshKeepalive(system);
      expect(sets()).toEqual([]);
      expect(logs).toEqual([]);
    }
  });

  test("should stay quiet when git refuses to write the setting", () => {
    const { system, logs } = repo({
      origin: "git@github.com:a/b.git",
      setStatus: 1,
    });
    ensureSshKeepalive(system);
    expect(logs).toEqual([]);
  });

  test("should treat an empty value as unset", () => {
    const { system, sets } = repo({
      origin: "git@github.com:a/b.git",
      sshCommand: "",
    });
    ensureSshKeepalive(system);
    expect(sets()).toHaveLength(1);
  });
});
