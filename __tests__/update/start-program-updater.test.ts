import { describe, expect, test, vi } from "vitest";

const { createUpdater, registerUpdateIpc, updater } = vi.hoisted(() => {
  const updater = { start: vi.fn(async () => undefined) };
  return {
    updater,
    createUpdater: vi.fn(() => updater),
    registerUpdateIpc: vi.fn(),
  };
});
vi.mock("../../lib/update/create-updater", () => ({ default: createUpdater }));
vi.mock("../../lib/update/update-ipc", () => ({ default: registerUpdateIpc }));

import startProgramUpdater from "../../lib/update/start-program-updater";

const context = {
  logger: { child: vi.fn() },
  policy: { isTrustedAppUrl: vi.fn() },
} as never;

describe("startProgramUpdater", () => {
  test("should read the program's feed and handijit's policy, then start", () => {
    const engine = {} as never;
    expect(
      startProgramUpdater({
        slug: "oto-servis",
        apiBaseUrl: "https://api.handijit.com/api",
        engine,
        context,
      })
    ).toBe(updater);
    expect(createUpdater).toHaveBeenCalledWith({
      engine,
      feedUrl: "https://indir.handijit.com/oto-servis/",
      downloadPageUrl: "https://www.handijit.com/programlar/oto-servis",
      logger: (context as { logger: unknown }).logger,
      policy: {
        url: "https://api.handijit.com/api/public/products/oto-servis/update-policy",
      },
    });
    expect(registerUpdateIpc).toHaveBeenCalledWith({
      updater,
      policy: (context as { policy: unknown }).policy,
    });
    expect(updater.start).toHaveBeenCalled();
  });

  test("should ask no policy of a local http target", () => {
    startProgramUpdater({
      slug: "x",
      apiBaseUrl: "http://localhost:8080/api",
      engine: {} as never,
      context,
    });
    expect(createUpdater).toHaveBeenLastCalledWith(
      expect.not.objectContaining({ policy: expect.anything() })
    );
  });
});
