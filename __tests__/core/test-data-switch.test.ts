import { beforeEach, describe, expect, test, vi } from "vitest";

const { app } = vi.hoisted(() => ({
  app: {
    commandLine: { hasSwitch: vi.fn(), getSwitchValue: vi.fn() },
    setPath: vi.fn(),
  },
}));
vi.mock("electron", () => ({ app }));

import applyTestDataSwitch from "../../lib/main/test-data-switch";

beforeEach(() => {
  app.commandLine.hasSwitch.mockReturnValue(true);
  app.commandLine.getSwitchValue.mockReturnValue("/tmp/smoke");
});

describe("applyTestDataSwitch", () => {
  test("should move the data folder when the hooks are on and the switch is given", () => {
    expect(applyTestDataSwitch(true)).toBe(true);
    expect(app.commandLine.hasSwitch).toHaveBeenCalledWith("handijit-app-data");
    expect(app.setPath).toHaveBeenCalledWith("appData", "/tmp/smoke");
  });

  test("should leave the folder in a production build, without the switch or its value", () => {
    expect(applyTestDataSwitch(false)).toBe(false);
    app.commandLine.hasSwitch.mockReturnValue(false);
    expect(applyTestDataSwitch(true)).toBe(false);
    app.commandLine.hasSwitch.mockReturnValue(true);
    app.commandLine.getSwitchValue.mockReturnValue("");
    expect(applyTestDataSwitch(true)).toBe(false);
    expect(app.setPath).not.toHaveBeenCalled();
  });
});
