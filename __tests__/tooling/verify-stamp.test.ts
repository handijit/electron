import { describe, expect, test } from "vitest";

import {
  stampFolder,
  verifiedState,
  verifyOnce,
} from "../../lib/tooling/cli/verify-stamp";
import type { RunCall } from "../helpers/fake-system";
import { fakeSystem, PACKAGE } from "../helpers/fake-system";

const FOLDER = "/Users/a/Library/Caches/handijit/verified/ornek-program";

type Tree = { dirty?: boolean; tree?: string; status?: number };

/** A program folder whose git answers come from `tree` (changed by the verify run if asked). */
const setup = ({
  tree = {},
  afterVerify,
  verifyStatus = 0,
  depsStatus = 0,
  files = {},
}: {
  tree?: Tree;
  afterVerify?: Tree;
  verifyStatus?: number;
  depsStatus?: number;
  files?: Record<string, string>;
} = {}) => {
  let state = tree;
  const fake = fakeSystem({
    env: { HOME: "/Users/a" },
    files: {
      "/p/package.json": JSON.stringify(PACKAGE),
      "/p/node_modules/.package-lock.json": "{}",
      "/p/node_modules/electron/package.json/index.js": '{"version":"45.7.0"}',
      ...files,
    },
    run: (call: RunCall) => {
      if (call.command === "npm") {
        if (afterVerify !== undefined) state = afterVerify;
        return { status: verifyStatus };
      }
      if (call.args[1] === "check-deps") return { status: depsStatus };
      if (call.command !== "git") return undefined;
      if (state.status !== undefined) return { status: state.status };
      if (call.args[0] === "status")
        return { stdout: state.dirty === true ? " M a.ts\n" : "" };
      return {
        stdout:
          call.args[1] === "HEAD"
            ? "c0ffee1234567890\n"
            : `${state.tree ?? "t1"}\n`,
      };
    },
  });
  const verifies = () =>
    fake.runs.filter((call) => call.command === "npm").length;
  const stamps = () =>
    [...fake.files.keys()].filter((path) => path.startsWith(FOLDER));
  return { ...fake, verifies, stamps };
};

describe("verifyOnce", () => {
  test("should stamp a green, clean tree and reuse it for the same content", () => {
    const first = setup();
    verifyOnce(first.system, { reuse: false });
    expect(first.verifies()).toBe(1);
    expect(first.stamps()).toHaveLength(1);
    const stamp = first.files.get(first.stamps()[0] as string) as string;
    expect(JSON.parse(stamp)).toEqual({
      commit: "c0ffee1234567890",
      tree: "t1",
      verifiedAt: "1970-01-01T00:00:00.000Z",
    });

    // Another clone of the same content: the stamp is found, verify is not run.
    const second = setup({ files: { [first.stamps()[0] as string]: stamp } });
    verifyOnce(second.system, { reuse: true });
    expect(second.verifies()).toBe(0);
    expect(second.logs.at(-1)).toMatch(
      /already verified at 1970-01-01T00:00:00.000Z on c0ffee123456.*--verify forces it$/
    );
    // The pre-push command names its own flag.
    verifyOnce(second.system, { reuse: true, forceFlag: "--force" });
    expect(second.logs.at(-1)).toMatch(/--force forces it$/);
    // Forced (`--verify`): it runs.
    verifyOnce(second.system, { reuse: false });
    expect(second.verifies()).toBe(1);
  });

  test("should check the packaged dependencies of the production build before the long tests", () => {
    const green = setup();
    verifyOnce(green.system, { reuse: true });
    expect(
      green.runs
        .filter((call) => call.command !== "git")
        .map((call) => [call.command, ...call.args].join(" "))
    ).toEqual([
      "npx electron-vite build",
      "npx handijit-desktop check-deps",
      "npm run verify",
    ]);
    expect(
      green.runs.find((call) => call.args[0] === "electron-vite")?.options?.env
    ).toEqual({ HANDIJIT_TARGET: "production" });

    const red = setup({ depsStatus: 1 });
    expect(() => verifyOnce(red.system, { reuse: true })).toThrow(
      /npx handijit-desktop failed/
    );
    expect(red.verifies()).toBe(0);
    expect(red.stamps()).toEqual([]);

    // A stamped content is neither built nor checked again.
    const [path] = green.stamps() as [string];
    const stamped = setup({
      files: { [path]: green.files.get(path) as string },
    });
    verifyOnce(stamped.system, { reuse: true });
    expect(stamped.runs.every((call) => call.command === "git")).toBe(true);
  });

  test("should run verify when the key does not match", () => {
    const first = setup();
    verifyOnce(first.system, { reuse: false });
    const [path] = first.stamps() as [string];
    const stamp = first.files.get(path) as string;
    for (const other of [
      setup({ tree: { tree: "t2" }, files: { [path]: stamp } }),
      setup({
        files: {
          [path]: stamp,
          "/p/node_modules/.package-lock.json": '{"changed":1}',
        },
      }),
      setup({
        files: {
          [path]: stamp,
          "/p/node_modules/electron/package.json/index.js":
            '{"version":"46.0.0"}',
        },
      }),
    ]) {
      verifyOnce(other.system, { reuse: true });
      expect(other.verifies()).toBe(1);
    }
  });

  test("should run a verify of another shape as it is written, whatever --touches says", () => {
    const other = setup();
    verifyOnce(other.system, { reuse: true, touches: ["a"] });
    expect(other.verifies()).toBe(1);
    expect(other.logs).toContain(
      "  ! --touches is not taken: the whole verify runs"
    );
    const bare = setup({ files: { "/p/package.json": '{"name":"x"}' } });
    verifyOnce(bare.system, { reuse: true });
    expect(bare.verifies()).toBe(1);
  });

  test("should run but never stamp or trust a dirty tree", () => {
    const clean = setup();
    verifyOnce(clean.system, { reuse: false });
    const [path] = clean.stamps() as [string];
    const dirty = setup({
      tree: { dirty: true },
      files: { [path]: clean.files.get(path) as string },
    });
    verifyOnce(dirty.system, { reuse: true });
    expect(dirty.verifies()).toBe(1);
    expect(dirty.stamps()).toEqual([path]);
    expect(dirty.logs).toContain(
      "  ! not a clean committed tree: verified, but not stamped"
    );
  });

  test("should not stamp a failed verify or a tree that changed while verifying", () => {
    const red = setup({ verifyStatus: 1 });
    expect(() => verifyOnce(red.system, { reuse: true })).toThrow(
      /npm run failed/
    );
    expect(red.stamps()).toEqual([]);
    const moved = setup({ afterVerify: { tree: "t2" } });
    verifyOnce(moved.system, { reuse: true });
    expect(moved.stamps()).toEqual([]);
    expect(moved.logs.at(-1)).toBe(
      "  ! the tree changed while verifying: not stamped"
    );
  });

  test("should fall back to the lockfile and know no state outside git", () => {
    const { system } = setup({
      files: { "/p/package-lock.json": "{}" },
    });
    const withHidden = verifiedState(system);
    const bare = fakeSystem({
      run: () => ({ status: 128 }),
    });
    expect(verifiedState(bare.system)).toBeUndefined();
    const noGitTree = fakeSystem({
      run: (call) =>
        call.args[0] === "rev-parse" ? { status: 128 } : undefined,
    });
    expect(verifiedState(noGitTree.system)).toBeUndefined();
    // No installed dependencies, no Electron: still a key, a different one.
    const plain = fakeSystem({
      files: { "/p/package-lock.json": "{}" },
      run: (call) =>
        call.command === "git" && call.args[0] === "rev-parse"
          ? { stdout: "x\n" }
          : undefined,
    });
    expect(verifiedState(plain.system)?.key).not.toBe(withHidden?.key);
    const noVersion = setup({
      files: { "/p/node_modules/electron/package.json/index.js": "{}" },
    });
    expect(verifiedState(noVersion.system)?.key).not.toBe(withHidden?.key);
  });
});

describe("stampFolder", () => {
  test("should use the operating system's cache folder", () => {
    const at = (platform: string, env: Record<string, string>) =>
      stampFolder(fakeSystem({ platform, env }).system, "@x/a b");
    expect(at("darwin", { HOME: "/h" })).toBe(
      "/h/Library/Caches/handijit/verified/_x_a_b"
    );
    expect(at("win32", { LOCALAPPDATA: "/L" })).toBe(
      "/L/handijit/verified/_x_a_b"
    );
    expect(at("win32", { USERPROFILE: "/U" })).toBe(
      "/U/AppData/Local/handijit/verified/_x_a_b"
    );
    expect(at("linux", { XDG_CACHE_HOME: "/c" })).toBe(
      "/c/handijit/verified/_x_a_b"
    );
    expect(at("linux", { HOME: "/h" })).toBe(
      "/h/.cache/handijit/verified/_x_a_b"
    );
    expect(at("linux", {})).toBe(".cache/handijit/verified/_x_a_b");
  });
});
