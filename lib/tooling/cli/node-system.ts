import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  cpSync,
  createReadStream,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, relative, sep } from "node:path";

import type { DevtoolsSend, System } from "./system";

/** Opens a DevTools session over Node's WebSocket client. */
const openDevtools = (socketUrl: string): Promise<DevtoolsSend> =>
  new Promise((done, reject) => {
    const socket = new WebSocket(socketUrl);
    let nextId = 0;
    const pending = new Map<number, (value: unknown) => void>();
    socket.addEventListener("message", (event) => {
      const message = JSON.parse(String(event.data)) as {
        id?: number;
        result?: unknown;
      };
      if (message.id === undefined) return;
      pending.get(message.id)?.(message.result);
      pending.delete(message.id);
    });
    socket.addEventListener("error", () =>
      reject(new Error("DevTools socket failed"))
    );
    socket.addEventListener("open", () =>
      done(
        (method, params = {}) =>
          new Promise((answer) => {
            nextId += 1;
            pending.set(nextId, answer);
            socket.send(JSON.stringify({ id: nextId, method, params }));
          })
      )
    );
  });

/** The real system of a program's folder: Node's processes, files, network and terminal. */
const createNodeSystem = (cwd: string): System => {
  const require = createRequire(join(cwd, "package.json"));
  // Electron started from a terminal that sets this would run as plain Node.
  const childEnv = (extra: Readonly<Record<string, string>> = {}) => {
    const env: Record<string, string | undefined> = {
      ...process.env,
      ...extra,
    };
    delete env["ELECTRON_RUN_AS_NODE"];
    return env;
  };
  return {
    cwd,
    platform: process.platform,
    arch: process.arch,
    env: process.env,
    execPath: process.execPath,
    nodeVersion: process.version,
    run: (command, args, options = {}) => {
      const result = spawnSync(command, [...args], {
        cwd,
        env: childEnv(options.env),
        stdio: options.quiet === true ? ["ignore", "pipe", "pipe"] : "inherit",
        encoding: "utf8",
        ...(options.timeoutMs === undefined
          ? {}
          : { timeout: options.timeoutMs }),
      });
      return {
        status: result.status,
        stdout: result.stdout ?? "",
        stderr: result.stderr ?? "",
      };
    },
    launch: (command, args) => {
      const child = spawn(command, [...args], {
        cwd,
        env: childEnv(),
        stdio: ["ignore", "ignore", "inherit"],
      });
      const exited = new Promise<void>((resolve) => {
        child.once("exit", () => resolve());
      });
      const gone = (): boolean =>
        child.exitCode !== null || child.signalCode !== null;
      const within = (ms: number): Promise<boolean> =>
        Promise.race([
          exited.then(() => true),
          new Promise<boolean>((resolve) => {
            setTimeout(() => resolve(gone()), ms).unref();
          }),
        ]);
      return {
        // 1.12.1: the copy a program runs from is removed only once it has exited; a program left
        // running from a removed copy crashes at its next helper process (Electron's CHECK on the
        // helper path), e.g. on a print preview.
        stop: async (graceMs = 5000) => {
          if (gone()) return true;
          child.kill("SIGTERM");
          if (await within(graceMs)) return true;
          child.kill("SIGKILL");
          return within(2000);
        },
      };
    },
    readText: (path) => readFileSync(path, "utf8"),
    writeText: (path, text) => {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, text);
    },
    exists: (path) => existsSync(path),
    list: (directory) => readdirSync(directory),
    size: (path) => statSync(path).size,
    hashFiles: (directory) =>
      existsSync(directory)
        ? Object.fromEntries(
            readdirSync(directory, { recursive: true, withFileTypes: true })
              .filter((entry) => entry.isFile())
              .map((entry) => join(entry.parentPath, entry.name))
              .toSorted()
              .map((path) => [
                relative(directory, path).split(sep).join("/"),
                createHash("sha256").update(readFileSync(path)).digest("hex"),
              ])
          )
        : {},
    sha512: (path) =>
      new Promise((done, reject) => {
        const hash = createHash("sha512");
        createReadStream(path)
          .on("data", (chunk) => hash.update(chunk))
          .on("end", () => done(hash.digest("base64")))
          .on("error", reject);
      }),
    tempDir: (prefix) => mkdtempSync(join(tmpdir(), prefix)),
    copy: (from, to) =>
      cpSync(from, to, { recursive: true, verbatimSymlinks: true }),
    remove: (path) =>
      rmSync(path, {
        recursive: true,
        force: true,
        maxRetries: 10,
        retryDelay: 300,
      }),
    resolve: (id, from) =>
      from === undefined
        ? require.resolve(id)
        : require.resolve(id, { paths: [from] }),
    load: (id) => require(id) as unknown,
    fetch: (input, init) => fetch(input, init),
    devtools: openDevtools,
    sleep: (ms) => new Promise((done) => setTimeout(done, ms)),
    now: () => Date.now(),
    log: (line) => process.stdout.write(`${line}\n`),
    error: (line) => process.stderr.write(`${line}\n`),
  };
};

export { createNodeSystem };
