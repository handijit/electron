import { describe, expect, test, vi } from "vitest";

import { installTest } from "../../lib/tooling/cli/install-test";
import type { RunCall } from "../helpers/fake-system";
import { fakeSystem, PACKAGE } from "../helpers/fake-system";

const A = "installers/ornek-program-1.0.0-win-x64.exe";
const B = "installers/ornek-program-1.0.1-win-x64.exe";
const EXE_A = "C:\\Users\\r\\AppData\\Local\\Programs\\ornek";

/** Windows with the registry answering the given entries in turn. */
const windows = (
  entries: (object | object[] | null)[],
  files: string[] = []
) => {
  const run = (call: RunCall) => {
    if (call.command !== "powershell") return {};
    const entry = entries.length > 1 ? entries.shift() : entries[0];
    return { stdout: entry === null ? "\n" : JSON.stringify(entry) };
  };
  return fakeSystem({
    platform: "win32",
    files: {
      "/p/package.json": JSON.stringify(PACKAGE),
      ...Object.fromEntries(files.map((file) => [file, ""])),
    },
    run,
  });
};

const entry = (version: string, folder: string | null = null) => ({
  DisplayVersion: version,
  InstallLocation: folder,
  UninstallString: `"${EXE_A}\\Uninstall Han Dijit Ornek.exe" /currentuser`,
});

describe("installTest", () => {
  test("should install, start, update over it and start again", async () => {
    const exe = `${EXE_A}\\Han Dijit Ornek.exe`;
    const { system, runs, logs } = windows(
      [null, entry("1.0.0"), entry("1.0.1", EXE_A)],
      [exe]
    );
    const smoke = vi.fn(async () => undefined);
    await installTest(system, [A, B], smoke);
    const installs = runs.filter((call) => call.command !== "powershell");
    expect(installs.map((call) => call.args)).toEqual([
      ["/S"],
      ["/S", "--updated"],
    ]);
    expect(smoke).toHaveBeenCalledTimes(2);
    expect(smoke).toHaveBeenCalledWith(exe);
    expect(logs.at(-1)).toBe(
      "install-test: 1.0.0 installed, updated to 1.0.1, both started"
    );
  });

  test.each([
    ["already installed", [entry("0.9.0")], /already installed/],
    [
      "the wrong version",
      [null, entry("0.9.0")],
      /installed version 0.9.0, expected 1.0.0/,
    ],
    ["no entry after the install", [null, null], /installed version none/],
    ["two entries", [null, [entry("1.0.0"), entry("1.0.0")]], /more than one/],
    [
      "no folder",
      [
        null,
        {
          DisplayVersion: "1.0.0",
          InstallLocation: null,
          UninstallString: null,
        },
      ],
      /no install folder/,
    ],
    ["no executable", [null, entry("1.0.0")], /is missing/],
  ])("should fail with %s", async (_name, entries, message) => {
    await expect(
      installTest(
        windows(entries as never).system,
        [A, B],
        async () => undefined
      )
    ).rejects.toThrow(message);
  });

  test("should read a runner without any uninstall entry as not installed", async () => {
    const exe = `${EXE_A}\\Han Dijit Ornek.exe`;
    let asked = 0;
    const { system } = fakeSystem({
      platform: "win32",
      files: { "/p/package.json": JSON.stringify(PACKAGE), [exe]: "" },
      run: (call) => {
        if (call.command !== "powershell") return {};
        asked += 1;
        // The registry key does not exist yet: PowerShell fails and prints nothing.
        if (asked === 1)
          return { status: 1, stdout: "", stderr: "PathNotFound" };
        return {
          stdout: JSON.stringify(entry(asked === 2 ? "1.0.0" : "1.0.1", EXE_A)),
        };
      },
    });
    await installTest(system, [A, B], async () => undefined);
    expect(asked).toBe(3);
  });

  test("should run on Windows with two installers named by version", async () => {
    await expect(
      installTest(fakeSystem().system, [A, B], async () => undefined)
    ).rejects.toThrow(/Windows only/);
    await expect(
      installTest(windows([null]).system, [A], async () => undefined)
    ).rejects.toThrow(/usage/);
    await expect(
      installTest(windows([null]).system, ["a.exe", B], async () => undefined)
    ).rejects.toThrow(/no version in a.exe/);
  });
});
