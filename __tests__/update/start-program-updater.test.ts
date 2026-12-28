import { describe, expect, test, vi } from "vitest";

const { createUpdater, registerUpdateIpc, updater } = vi.hoisted(() => {
  const updater = {
    start: vi.fn(async () => undefined),
    mayReopen: vi.fn(() => true),
  };
  return {
    updater,
    createUpdater: vi.fn(() => updater),
    registerUpdateIpc: vi.fn(),
  };
});
vi.mock("../../lib/update/create-updater", () => ({ default: createUpdater }));
vi.mock("../../lib/update/update-ipc", () => ({ default: registerUpdateIpc }));

import startProgramUpdater from "../../lib/update/start-program-updater";

const onReopen = vi.fn();
const context = {
  logger: { child: vi.fn() },
  policy: { isTrustedAppUrl: vi.fn() },
  onReopen,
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
    // 2.8.3: the updater says whether the program may start itself again after its end.
    expect(onReopen).toHaveBeenCalledExactlyOnceWith(updater.mayReopen);
  });

  test("should ask no policy of a local http target", () => {
    startProgramUpdater({
      slug: "x",
      apiBaseUrl: "http://localhost:8080/api",
      engine: {} as never,
      // A context of before 2.8.3.
      context: { ...(context as object), onReopen: undefined } as never,
    });
    expect(createUpdater).toHaveBeenLastCalledWith(
      expect.not.objectContaining({ policy: expect.anything() })
    );
  });
});
