import { vi } from "vitest";

import type {
  DevtoolsSend,
  RunOptions,
  RunResult,
  System,
} from "../../lib/tooling/cli/system";

type RunCall = {
  readonly command: string;
  readonly args: readonly string[];
  readonly options: RunOptions | undefined;
};

type FakeSystemOptions = {
  readonly files?: Record<string, string>;
  readonly dirs?: Record<string, string[]>;
  readonly platform?: string;
  readonly arch?: string;
  readonly env?: Record<string, string | undefined>;
  /** Answers a run; default exit 0 with no output. */
  readonly run?: (call: RunCall) => Partial<RunResult> | undefined;
  readonly fetch?: (url: string, init?: RequestInit) => Promise<Response>;
  /** What the launched program's `stop` resolves: whether it exited (default true). */
  readonly stopResult?: boolean;
  readonly devtools?: (socketUrl: string) => Promise<DevtoolsSend>;
};

/** A system in memory: files by absolute path, every run and log recorded. */
const fakeSystem = (options: FakeSystemOptions = {}) => {
  const files = new Map(Object.entries(options.files ?? {}));
  const runs: RunCall[] = [];
  const logs: string[] = [];
  const errors: string[] = [];
  const removed: string[] = [];
  const copied: [string, string][] = [];
  const launched: { command: string; args: readonly string[] }[] = [];
  const stop = vi.fn(async () => options.stopResult ?? true);
  let clock = 0;
  const system: System = {
    cwd: "/p",
    platform: options.platform ?? "darwin",
    arch: options.arch ?? "arm64",
    env: options.env ?? {},
    execPath: "/node",
    nodeVersion: "v24.0.0",
    run: (command, args, runOptions) => {
      const call = { command, args, options: runOptions };
      runs.push(call);
      return { status: 0, stdout: "", stderr: "", ...options.run?.(call) };
    },
    launch: (command, args) => {
      launched.push({ command, args });
      return { stop };
    },
    readText: (path) => {
      const text = files.get(path);
      if (text === undefined) throw new Error(`no file ${path}`);
      return text;
    },
    writeText: (path, text) => void files.set(path, text),
    exists: (path) =>
      files.has(path) ||
      Object.keys(options.dirs ?? {}).some((dir) => dir === path) ||
      [...files.keys()].some((file) => file.startsWith(`${path}/`)),
    list: (directory) =>
      options.dirs?.[directory] ??
      [...files.keys()]
        .filter((path) => path.startsWith(`${directory}/`))
        .map((path) => path.slice(directory.length + 1))
        .filter((name) => !name.includes("/")),
    size: (path) => (files.get(path) ?? "").length,
    hashFiles: (directory) =>
      Object.fromEntries(
        [...files]
          .filter(([path]) => path.startsWith(`${directory}/`))
          .map(([path, text]) => [path.slice(directory.length + 1), text])
      ),
    sha512: async (path) => `sha-${path.split("/").at(-1) ?? ""}`,
    tempDir: (prefix) => `/tmp/${prefix}x`,
    remove: (path) => {
      removed.push(path);
      files.delete(path);
    },
    copy: (from, to) => void copied.push([from, to]),
    resolve: (id, from) =>
      from === undefined
        ? `/p/node_modules/${id}/index.js`
        : `/p/node_modules/${id}`,
    load: (id) => `/p/node_modules/${id}/dist/electron`,
    fetch: (input, init) =>
      (options.fetch ?? (async () => new Response("", { status: 404 })))(
        String(input),
        init
      ),
    devtools: options.devtools ?? (async () => async () => undefined),
    sleep: async (ms) => {
      clock += ms;
    },
    now: () => clock,
    log: (line) => void logs.push(line),
    error: (line) => void errors.push(line),
  };
  return { system, runs, logs, errors, removed, copied, launched, stop, files };
};

const PACKAGE = {
  name: "ornek-program",
  productName: "Han Dijit Ornek",
  version: "1.0.0",
  scripts: { verify: "npm run lint && npm test" },
  handijitProgram: { smoke: { expect: ["Bugün"], dismiss: ["Şimdilik geç"] } },
};

export type { FakeSystemOptions, RunCall };
export { fakeSystem, PACKAGE };
