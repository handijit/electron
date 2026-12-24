import { readlinkSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { basename, join } from "node:path";

import { afterEach, describe, expect, test, vi } from "vitest";

import { createNodeSystem } from "../../lib/tooling/cli/node-system";

const ROOT = process.cwd();

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("createNodeSystem", () => {
  test("should run commands quietly or with the terminal, without ELECTRON_RUN_AS_NODE", () => {
    vi.stubEnv("ELECTRON_RUN_AS_NODE", "1");
    const system = createNodeSystem(ROOT);
    expect(system.cwd).toBe(ROOT);
    expect(system.platform).toBe(process.platform);
    expect(system.execPath).toBe(process.execPath);
    expect(system.env).toBe(process.env);
    const result = system.run(
      process.execPath,
      [
        "-e",
        "process.stdout.write(String(process.env.ELECTRON_RUN_AS_NODE) + process.env.EXTRA)",
      ],
      { quiet: true, env: { EXTRA: "!" }, timeoutMs: 10_000 }
    );
    expect(result).toEqual({ status: 0, stdout: "undefined!", stderr: "" });
    expect(system.run(process.execPath, ["-e", "process.exit(3)"])).toEqual({
      status: 3,
      stdout: "",
      stderr: "",
    });
  });

  test("should launch and stop a program", async () => {
    const system = createNodeSystem(ROOT);
    const child = system.launch(process.execPath, [
      "-e",
      "setTimeout(() => {}, 30000)",
    ]);
    // 1.12.1: stop waits for the exit; a second stop of a gone program says so at once.
    expect(await child.stop()).toBe(true);
    expect(await child.stop()).toBe(true);
    expect(system.now()).toBeGreaterThan(0);
  });

  test("1.12.1: a program that ignores SIGTERM is killed after the grace", async () => {
    const system = createNodeSystem(ROOT);
    // The program says when its SIGTERM handler is in place: a fixed wait raced a slow start
    // (SIGTERM came first and ended it, so the SIGKILL path went untested on a busy machine).
    const ready = join(system.tempDir("sigterm-"), "ready");
    const child = system.launch(process.execPath, [
      "-e",
      `process.on('SIGTERM', () => {}); require('node:fs').writeFileSync(${JSON.stringify(ready)}, ''); setTimeout(() => {}, 30000)`,
    ]);
    while (!system.exists(ready)) await system.sleep(20);
    expect(await child.stop(200)).toBe(true);
  });

  test("should read, list, measure, hash and remove files", async () => {
    const system = createNodeSystem(ROOT);
    const folder = system.tempDir("node-system-");
    const file = join(folder, "a.txt");
    writeFileSync(file, "abc");
    expect(system.readText(file)).toBe("abc");
    system.writeText(join(folder, "b", "c.txt"), "new");
    expect(system.readText(join(folder, "b", "c.txt"))).toBe("new");
    system.remove(join(folder, "b"));
    expect(system.nodeVersion).toBe(process.version);
    expect(system.exists(file)).toBe(true);
    expect(system.list(folder)).toEqual(["a.txt"]);
    expect(system.size(file)).toBe(3);
    expect(await system.sha512(file)).toBe(
      "3a81oZNherrMQXNJriBBMRLm+k6JqX6iCp7u5ktV05ohkpkqJ0/BqDa6PCOj/uu9RU1EI2Q86A4qmslPpUyknw=="
    );
    await expect(system.sha512(join(folder, "none"))).rejects.toThrow();
    system.writeText(join(folder, "tree", "b", "c.txt"), "abc");
    expect(system.hashFiles(join(folder, "tree"))).toEqual({
      "b/c.txt":
        "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    });
    expect(system.hashFiles(join(folder, "none"))).toEqual({});
    // A bundle's links stay links in its copy (a macOS framework's Versions/Current).
    symlinkSync("a.txt", join(folder, "link"));
    system.copy(folder, join(folder, "..", `${basename(folder)}-copy`));
    const copy = join(folder, "..", `${basename(folder)}-copy`);
    expect(readlinkSync(join(copy, "link"))).toBe("a.txt");
    expect(system.readText(join(copy, "a.txt"))).toBe("abc");
    system.remove(copy);
    system.remove(folder);
    expect(system.exists(folder)).toBe(false);
  });

  test("should resolve and load modules from the program's folder", () => {
    const system = createNodeSystem(ROOT);
    expect(system.resolve("zod")).toContain(join("node_modules", "zod"));
    expect(system.resolve("zod", join(ROOT, "node_modules"))).toContain("zod");
    expect((system.load("zod/package.json") as { name: string }).name).toBe(
      "zod"
    );
  });

  test("should fetch over the network and print to the terminal", async () => {
    const server = createServer((_request, response) => response.end("[]"));
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    const { port } = server.address() as { port: number };
    const system = createNodeSystem(ROOT);
    expect(
      await (await system.fetch(`http://127.0.0.1:${port}/`)).json()
    ).toEqual([]);
    server.close();
    const out = vi.spyOn(process.stdout, "write").mockReturnValue(true);
    const err = vi.spyOn(process.stderr, "write").mockReturnValue(true);
    system.log("a");
    system.error("b");
    expect(out).toHaveBeenCalledWith("a\n");
    expect(err).toHaveBeenCalledWith("b\n");
  });

  test("should talk to a page over a DevTools socket", async () => {
    const sockets: FakeSocket[] = [];
    class FakeSocket extends EventTarget {
      readonly sent: string[] = [];
      constructor(readonly url: string) {
        super();
        sockets.push(this);
      }
      send(text: string): void {
        this.sent.push(text);
      }
      answer(data: unknown): void {
        this.dispatchEvent(
          Object.assign(new Event("message"), { data: JSON.stringify(data) })
        );
      }
    }
    vi.stubGlobal("WebSocket", FakeSocket);
    const system = createNodeSystem(ROOT);
    const opening = system.devtools("ws://page");
    const socket = sockets[0] as FakeSocket;
    socket.dispatchEvent(new Event("open"));
    const send = await opening;
    const answered = send("Runtime.evaluate", { expression: "1" });
    socket.answer({ method: "Log.entryAdded" });
    socket.answer({ id: 1, result: { value: 1 } });
    expect(await answered).toEqual({ value: 1 });
    const bare = send("Page.enable");
    expect(JSON.parse(socket.sent[1] as string)).toEqual({
      id: 2,
      method: "Page.enable",
      params: {},
    });
    socket.answer({ id: 2 });
    expect(await bare).toBeUndefined();
    const failing = system.devtools("ws://gone");
    (sockets[1] as FakeSocket).dispatchEvent(new Event("error"));
    await expect(failing).rejects.toThrow(/DevTools socket failed/);
  });
});
