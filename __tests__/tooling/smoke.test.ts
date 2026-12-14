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
    expect(launched[0]?.args).toContain(
      "--handijit-app-data=/tmp/ornek-program-smoke-x"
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

  test("should start a packaged program at the given width", async () => {
    const { system, launched, page } = setup([drawn]);
    await smoke(system, { app: "/A.app/Contents/MacOS/A", width: 1280 });
    expect(launched[0]?.command).toBe("/A.app/Contents/MacOS/A");
    expect(launched[0]?.args[0]).toMatch(/^--remote-debugging-port=/);
    expect(page.sent[0]).toMatchObject({ params: { width: 1280 } });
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
