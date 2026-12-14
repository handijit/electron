import { describe, expect, test } from "vitest";

import { resolveBuildTarget } from "../../lib/tooling/target";

describe("resolveBuildTarget", () => {
  test("should be local unless production is asked for", () => {
    expect(resolveBuildTarget({})).toMatchObject({
      name: "local",
      license: "test",
      testHooks: true,
    });
    expect(resolveBuildTarget({ HANDIJIT_TARGET: " " }).name).toBe("local");
    expect(resolveBuildTarget({ HANDIJIT_TARGET: "local" }).name).toBe("local");
  });

  test("should give production https addresses and no test hook", () => {
    const target = resolveBuildTarget({ HANDIJIT_TARGET: "production" });
    expect(target).toEqual({
      name: "production",
      apiBaseUrl: "https://api.handijit.com/api",
      webUrl: "https://www.handijit.com",
      license: "handijit",
      testHooks: false,
    });
  });

  test("should refuse an unknown target", () => {
    expect(() => resolveBuildTarget({ HANDIJIT_TARGET: "staging" })).toThrow(
      /staging/
    );
  });
});
