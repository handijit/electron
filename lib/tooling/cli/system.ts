/** A finished command. */
type RunResult = {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
};

/** How a command runs: with the terminal (default) or with its output captured (`quiet`). */
type RunOptions = {
  readonly env?: Readonly<Record<string, string>>;
  readonly quiet?: boolean;
  readonly timeoutMs?: number;
};

/** One DevTools session on a page: sends a method, answers its result. */
type DevtoolsSend = (
  method: string,
  params?: Readonly<Record<string, unknown>>
) => Promise<unknown>;

/**
 * Everything the commands touch outside themselves: the processes, the files, the network and
 * the terminal. The commands are pure over it; `createNodeSystem` is the real one.
 */
type System = {
  /** The program's folder (where package.json is). */
  readonly cwd: string;
  readonly platform: string;
  /** The processor family (`arm64`, `x64`), as Node names it. */
  readonly arch: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  /** Node's own executable. */
  readonly execPath: string;
  /** Node's version (`process.version`). */
  readonly nodeVersion: string;
  /** Runs a command without a shell; the arguments never carry a secret. */
  readonly run: (
    command: string,
    args: readonly string[],
    options?: RunOptions
  ) => RunResult;
  /** Starts a long-running program; `stop` ends it. */
  /**
   * Starts a program. `stop` asks it to quit (SIGTERM), waits for it to exit, ends it (SIGKILL)
   * after `graceMs` (default 5 s) and resolves whether it is gone (1.12.1).
   */
  readonly launch: (
    command: string,
    args: readonly string[]
  ) => { readonly stop: (graceMs?: number) => Promise<boolean> };
  readonly readText: (path: string) => string;
  /** Writes a text file, creating its folders. */
  readonly writeText: (path: string, text: string) => void;
  readonly exists: (path: string) => boolean;
  readonly list: (directory: string) => string[];
  readonly size: (path: string) => number;
  /** Every file under a folder by its path from it, with its SHA-256; none for a missing folder. */
  readonly hashFiles: (directory: string) => Readonly<Record<string, string>>;
  /** The file's SHA-512 in base64 (electron-builder's channel file form). */
  readonly sha512: (path: string) => Promise<string>;
  /** A new empty folder under the system's temporary folder. */
  readonly tempDir: (prefix: string) => string;
  readonly remove: (path: string) => void;
  /** Copies a folder (an app bundle) with its links as they are. */
  readonly copy: (from: string, to: string) => void;
  /** Resolves a module from the program's folder (`require.resolve`), optionally via others. */
  readonly resolve: (id: string, from?: string) => string;
  /** What the module exports (`require`), from the program's folder. */
  readonly load: (id: string) => unknown;
  readonly fetch: typeof fetch;
  /** Opens a DevTools session on a page's WebSocket. */
  readonly devtools: (socketUrl: string) => Promise<DevtoolsSend>;
  readonly sleep: (ms: number) => Promise<void>;
  readonly now: () => number;
  readonly log: (line: string) => void;
  readonly error: (line: string) => void;
};

/** A command that cannot go on: its message is printed, the exit code is 1. */
class CommandError extends Error {
  override readonly name = "CommandError";
}

const fail = (message: string): never => {
  throw new CommandError(message);
};

/** Runs a command and fails unless it exits with 0. */
const runOrFail = (
  system: System,
  command: string,
  args: readonly string[],
  options?: RunOptions
): RunResult => {
  const result = system.run(command, args, options);
  if (result.status !== 0) {
    if (options?.quiet === true && result.stderr !== "")
      system.error(result.stderr.trimEnd());
    fail(`${command} ${args[0] ?? ""} failed (exit ${String(result.status)})`);
  }
  return result;
};

export type { DevtoolsSend, RunOptions, RunResult, System };
export { CommandError, fail, runOrFail };
