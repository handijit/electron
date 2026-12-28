import { describe, expect, test, vi } from "vitest";

import { smoke } from "../../lib/tooling/cli/smoke";
import type { DevtoolsSend } from "../../lib/tooling/cli/system";
import { fakeSystem, PACKAGE } from "../helpers/fake-system";

const PAGE = {
  type: "page",
  url: "app://bundle/index.html",
  webSocketDebuggerUrl: "ws://page",
};

type State = { title: string; text: string; bridge: string[]; node: boolean };

/** A page whose text goes through the given states, one per read. */
const pageWith = (states: (State | null)[]) => {
  const sent: { method: string; params: unknown }[] = [];
  const send: DevtoolsSend = async (method, params) => {
    sent.push({ method, params });
    if (
      method !== "Runtime.evaluate" ||
      (params as { returnByValue?: boolean }).returnByValue !== true
    )
      return undefined;
    const state = states.length > 1 ? states.shift() : states[0];
    return state === null ? undefined : { result: { value: state } };
  };
  return { send, sent };
};

const drawn: State = {
  title: "Han Dijit Ornek",
  text: "Bugün",
  bridge: ["invoke", "on"],
  node: false,
};

const setup = (
  states: (State | null)[],
  pkg: object = PACKAGE,
  targets: unknown[] = [PAGE]
) => {
  const page = pageWith(states);
  let asked = 0;
  const fake = fakeSystem({
    files: { "/p/package.json": JSON.stringify(pkg) },
    fetch: async () => {
      asked += 1;
      if (asked === 1) throw new Error("not listening");
      return new Response(JSON.stringify(targets));
    },
    devtools: vi.fn(async () => page.send),
  });
  return { ...fake, page };
};

describe("smoke", () => {
  test("should start the built program and read its first screen", async () => {
    const { system, launched, logs, page, stop, removed } = setup([
      { ...drawn, text: "Kurulum · Şimdilik geç" },
      drawn,
    ]);
    await smoke(system, {});
    expect(launched[0]?.command).toBe("/p/node_modules/electron/dist/electron");
    expect(launched[0]?.args[0]).toBe("/p");
    // The guard: no smoke launch reaches the user's screen, key store or data.
    expect(launched[0]?.args).toEqual(
      expect.arrayContaining([
        "--handijit-quiet",
        "--use-mock-keychain",
        "--password-store=basic",
        "--handijit-app-data=/tmp/ornek-program-smoke-x",
        "--user-data-dir=/tmp/ornek-program-smoke-x/user-data",
      ])
    );
    expect(page.sent[0]).toMatchObject({
      method: "Emulation.setDeviceMetricsOverride",
      params: { width: 1440 },
    });
    expect(
      page.sent.some(({ params }) =>
        String((params as { expression?: string }).expression).includes(
          "Şimdilik geç"
        )
      )
    ).toBe(true);
    expect(logs[0]).toMatch(/"Han Dijit Ornek" drew its first screen/);
    expect(stop).toHaveBeenCalled();
    expect(removed).toEqual(["/tmp/ornek-program-smoke-x"]);
  });

  test("should start a copy of a packaged program outside the project, at the given width", async () => {
    const { system, launched, page, copied, removed, logs } = setup([drawn]);
    await smoke(system, {
      app: "/p/dist/mac-arm64/A.app/Contents/MacOS/A",
      width: 1280,
    });
    // From inside the project Node would find a module the package lacks in its node_modules.
    expect(copied).toEqual([
      ["/p/dist/mac-arm64/A.app", "/tmp/ornek-program-package-x/A.app"],
    ]);
    expect(launched[0]?.command).toBe(
      "/tmp/ornek-program-package-x/A.app/Contents/MacOS/A"
    );
    expect(launched[0]?.args[0]).toMatch(/^--remote-debugging-port=/);
    expect(page.sent[0]).toMatchObject({ params: { width: 1280 } });
    expect(removed).toContain("/tmp/ornek-program-package-x");
    expect(logs[0]).toMatch(/run from a copy outside the project/);
  });

  test("should wait for the sign-in of a production build, launched off the user's key store", async () => {
    const pkg = {
      ...PACKAGE,
      handijitProgram: {
        smoke: { expect: ["Bugün"], activation: ["Lisansı etkinleştirin"] },
      },
    };
    const { system, launched, logs } = setup(
      [{ ...drawn, text: "Lisansı etkinleştirin" }],
      pkg
    );
    await smoke(system, {
      app: "/p/dist/mac-arm64/A.app/Contents/MacOS/A",
      activation: true,
    });
    expect(launched[0]?.args).toEqual(
      expect.arrayContaining([
        "--handijit-quiet",
        "--use-mock-keychain",
        "--user-data-dir=/tmp/ornek-program-smoke-x/user-data",
      ])
    );
    expect(logs[0]).toMatch(/drew its first screen/);
  });

  test("should refuse an activation smoke test without its texts", async () => {
    const { system, launched } = setup([drawn]);
    await expect(smoke(system, { activation: true })).rejects.toThrow(
      /smoke\.activation names no text/
    );
    expect(launched).toEqual([]);
  });

  test("should bound each ask for the page, so a held main process cannot hang it", async () => {
    const page = pageWith([drawn]);
    const inits: (RequestInit | undefined)[] = [];
    const { system } = fakeSystem({
      files: { "/p/package.json": JSON.stringify(PACKAGE) },
      fetch: async (_url, init) => {
        inits.push(init);
        return new Response(JSON.stringify([PAGE]));
      },
      devtools: vi.fn(async () => page.send),
    });
    await smoke(system, {});
    expect(inits[0]?.signal).toBeInstanceOf(AbortSignal);
  });

  test("1.12.1: the copy is removed only after the program has exited; one that will not quit is kept and fails", async () => {
    const page = pageWith([drawn, drawn]);
    const order: string[] = [];
    const made = fakeSystem({
      files: { "/p/package.json": JSON.stringify(PACKAGE) },
      fetch: async () => new Response(JSON.stringify([PAGE])),
      devtools: vi.fn(async () => page.send),
    });
    made.stop.mockImplementationOnce(async () => {
      order.push("stopped");
      return true;
    });
    const remove = made.system.remove;
    (made.system as { remove: (path: string) => void }).remove = (path) => {
      order.push(`removed ${path}`);
      remove(path);
    };
    await smoke(made.system, {
      app: "/p/dist/mac-arm64/A.app/Contents/MacOS/A",
    });
    expect(order[0]).toBe("stopped");
    expect(order).toContain("removed /tmp/ornek-program-package-x");

    const stuck = fakeSystem({
      files: { "/p/package.json": JSON.stringify(PACKAGE) },
      fetch: async () => new Response(JSON.stringify([PAGE])),
      devtools: vi.fn(async () => pageWith([drawn]).send),
      stopResult: false,
    });
    await expect(
      smoke(stuck.system, { app: "/p/dist/mac-arm64/A.app/Contents/MacOS/A" })
    ).rejects.toThrow(/did not quit/);
    expect(stuck.removed).toEqual([]);
  });

  test("1.12.1: a failed smoke test keeps its own failure even when the program will not quit", async () => {
    const stuck = fakeSystem({
      files: { "/p/package.json": JSON.stringify(PACKAGE) },
      fetch: async () => new Response(JSON.stringify([PAGE])),
      devtools: vi.fn(async () => pageWith([{ ...drawn, node: true }]).send),
      stopResult: false,
    });
    await expect(smoke(stuck.system, {})).rejects.toThrow(/reach Node/);
  });

  test("should start an installed program where it is", async () => {
    const { system, launched, copied } = setup([drawn]);
    await smoke(system, { app: "C:/Programs/A/A.exe", isolate: false });
    expect(copied).toEqual([]);
    expect(launched[0]?.command).toBe("C:/Programs/A/A.exe");
  });

  test("should copy a Windows or Linux program's folder", async () => {
    const { system, launched, copied } = setup([drawn]);
    await smoke(system, { app: "/p/dist/win-unpacked/A.exe" });
    expect(copied).toEqual([
      ["/p/dist/win-unpacked", "/tmp/ornek-program-package-x/win-unpacked"],
    ]);
    expect(launched[0]?.command).toBe(
      "/tmp/ornek-program-package-x/win-unpacked/A.exe"
    );
  });

  test.each([
    ["the page reaches Node", { ...drawn, node: true }, /reach Node/],
    [
      "the bridge is wider",
      { ...drawn, bridge: ["invoke", "on", "send"] },
      /unexpected bridge: invoke,on,send/,
    ],
  ])("should fail when %s", async (_name, state, message) => {
    await expect(smoke(setup([state]).system, {})).rejects.toThrow(message);
  });

  test("should fail when the first screen never comes", async () => {
    await expect(
      smoke(setup([{ ...drawn, text: "Yükleniyor" }]).system, {
        timeoutMs: 1000,
      })
    ).rejects.toThrow(/was not drawn; the page shows: "Yükleniyor"/);
    await expect(
      smoke(setup([null]).system, { timeoutMs: 1000 })
    ).rejects.toThrow(/shows: null/);
  });

  test("should fail when no window appears", async () => {
    await expect(
      smoke(
        setup([drawn], PACKAGE, [{ ...PAGE, url: "devtools://x" }]).system,
        { timeoutMs: 1000 }
      )
    ).rejects.toThrow(/no window/);
  });

  test("should need the first screen's texts", async () => {
    const bare = { ...PACKAGE, handijitProgram: undefined };
    await expect(smoke(setup([drawn], bare).system, {})).rejects.toThrow(
      /smoke.expect/
    );
  });
});
