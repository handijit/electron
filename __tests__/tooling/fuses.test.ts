import { describe, expect, test } from "vitest";

import {
  ELECTRON_FUSES,
  EXPECTED_FUSE_STATES,
  wrongFuses,
} from "../../lib/tooling/fuses";

const ALL_RIGHT = Object.entries(EXPECTED_FUSE_STATES)
  .map(([fuse, state]) => `${fuse} is ${state}`)
  .join("\n");

describe("fuses", () => {
  test("should close the Node roads and keep the asar checked", () => {
    expect(ELECTRON_FUSES).toMatchObject({
      runAsNode: false,
      enableNodeCliInspectArguments: false,
      enableEmbeddedAsarIntegrityValidation: true,
      onlyLoadAppFromAsar: true,
    });
  });

  test("should find no wrong fuse in a right read-back", () => {
    expect(wrongFuses(ALL_RIGHT)).toEqual([]);
  });

  test("should name each fuse in the wrong state", () => {
    expect(
      wrongFuses(
        ALL_RIGHT.replace("RunAsNode is Disabled", "RunAsNode is Enabled")
      )
    ).toEqual(["RunAsNode not Disabled"]);
  });
});
