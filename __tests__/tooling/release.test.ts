import { describe, expect, test } from "vitest";

import { SSH_OPTIONS } from "../../lib/tooling/cli/host";
import { release } from "../../lib/tooling/cli/release";
import { stampFolder, verifiedState } from "../../lib/tooling/cli/verify-stamp";
import { EXPECTED_FUSE_STATES } from "../../lib/tooling/fuses";
import { releaseFiles } from "../../lib/tooling/release-plan";
import type { RunCall } from "../helpers/fake-system";
import { fakeSystem, PACKAGE } from "../helpers/fake-system";

const SLUG = "ornek-program";
const FEED = `https://indir.handijit.com/${SLUG}/`;
const FUSES = Object.entries(EXPECTED_FUSE_STATES)
  .map(([fuse, state]) => `${fuse} is ${state}`)
  .join("\n");
const SIGNED = {
  DESKTOP_MAC_SIGN: "1",
  APPLE_API_KEY: "/keys/k.p8",
  APPLE_API_KEY_ID: "kid",
  APPLE_API_ISSUER: "iss",
  RELEASE_API_TOKEN: "t",
};

type Setup = {
  readonly env?: Record<string, string | undefined>;
  readonly platform?: string;
  readonly arch?: string;
  readonly files?: Record<string, string | null>;
  readonly apps?: string[];
  readonly run?: (call: RunCall) => object | undefined;
  readonly statuses?: number[];
};

const channelFile = (files: string[], version = "1.0.0") =>
  [
    `version: ${version}`,
    "files:",
    ...files.flatMap((file) => [
      `  - url: ${file}`,
      `    sha512: sha-${file}`,
      `    size: ${file.length}`,
    ]),
    "",
  ].join("\n");

const setup = ({
  env = {},
  platform = "darwin",
  arch = "arm64",
  files = {},
  apps,
  run,
  statuses = [201],
}: Setup = {}) => {
  const { artifacts } = releaseFiles(SLUG, "1.0.0", "stable");
  const dist = Object.fromEntries(
    artifacts.map((file) => [`/p/dist/${file}`, file])
  );
  const all: Record<string, string | null> = {
    "/p/package.json": JSON.stringify(PACKAGE),
    "/p/CHANGELOG.md": "## 1.0.0 (2026-12-20)\n\n- İlk sürüm\n",
    ...dist,
    "/p/dist/latest-mac.yml": channelFile(
      artifacts.filter(
        (file) => file.includes("-mac-") && file.endsWith(".zip")
      )
    ),
    "/p/dist/latest.yml": channelFile([`${SLUG}-1.0.0-win-x64.exe`]),
    "/p/dist/mac-arm64/Han Dijit Ornek.app": "",
    "/p/dist/mac/Han Dijit Ornek.app": "",
    "/p/dist/win-unpacked/resources/app-update.yml": `provider: generic\nurl: ${FEED}\n`,
    "/keys/k.p8": "",
    ...files,
  };
  const fetched: { url: string; init?: RequestInit }[] = [];
  const fake = fakeSystem({
    platform,
    arch,
    env,
    files: Object.fromEntries(
      Object.entries(all).filter(([, text]) => text !== null)
    ) as Record<string, string>,
    dirs: {
      "/p/dist": apps ?? ["mac-arm64", "mac", "win-unpacked", "latest.yml"],
    },
    run: (call) => {
      const own = run?.(call);
      if (own !== undefined) return own;
      if (call.command === "/node") return { stdout: FUSES };
      if (call.command === "security")
        return {
          stdout: '  1) ABC "Developer ID Application: Han Dijit (TEAM)"\n',
        };
      if (call.command === "curl") {
        const file = String(call.args.at(-1)).split("/").at(-1) ?? "";
        return {
          stdout: `HTTP/2 301\r\n\r\nHTTP/2 200\r\ncontent-length: ${(all[`/p/dist/${file}`] ?? "").length}\r\n`,
        };
      }
      return undefined;
    },
    fetch: async (url, init) => {
      fetched.push({ url, ...(init === undefined ? {} : { init }) });
      return new Response("", {
        status:
          statuses.length > 1
            ? (statuses.shift() as number)
            : (statuses[0] as number),
      });
    },
  });
  return { ...fake, fetched };
};

const commands = (runs: RunCall[]) =>
  runs.map((call) => [call.command, ...call.args].join(" "));

describe("release", () => {
  test("should build, check and plan in a dry run without uploading", async () => {
    const { system, runs, logs, removed, fetched } = setup();
    await release(system, { dryRun: true });
    const done = commands(runs);
    expect(done).toContain("npx electron-vite build");
    // The program is verified before the build, the built main side and the packaged program after it.
    const order = [
      "npm run verify",
      "npx electron-vite build",
      "npx handijit-desktop check-deps",
      "npx handijit-desktop smoke --app /p/dist/mac-arm64/Han Dijit Ornek.app/Contents/MacOS/Han Dijit Ornek --activation",
    ].map((line) => done.lastIndexOf(line));
    expect(order.every((index) => index !== -1)).toBe(true);
    expect([...order].sort((x, y) => x - y)).toEqual(order);
    expect(
      runs.find((call) => call.args[0] === "electron-vite")?.options?.env
    ).toEqual({
      HANDIJIT_TARGET: "production",
    });
    expect(
      runs.find((call) => call.args[0] === "electron-builder")?.options?.env
    ).toEqual({
      HANDIJIT_TARGET: "production",
      CSC_IDENTITY_AUTO_DISCOVERY: "false",
    });
    expect(removed).toEqual(["/p/dist"]);
    expect(
      done.some((line) => line.startsWith("ssh") || line.startsWith("scp"))
    ).toBe(false);
    expect(fetched).toEqual([]);
    expect(logs).toContain(
      "  dry run without DESKTOP_MAC_SIGN=1: macOS ad-hoc signed, not notarized"
    );
    expect(logs.at(-1)).toMatch(/Dry run complete/);
  });

  test("should not verify content already verified, but always measure the package", async () => {
    const git = (call: RunCall) =>
      call.command === "git" && call.args[0] === "rev-parse"
        ? { stdout: call.args[1] === "HEAD" ? "abc123\n" : "tree1\n" }
        : undefined;
    const probe = setup({ env: { HOME: "/h" }, run: git });
    const state = verifiedState(probe.system);
    const stamp = `${stampFolder(probe.system, SLUG)}/${state?.key ?? ""}`;
    const stamped = {
      [stamp]:
        '{"commit":"abc123","tree":"tree1","verifiedAt":"2026-12-17T08:00:00.000Z"}',
    };
    const { system, runs, logs } = setup({
      env: { HOME: "/h" },
      run: git,
      files: stamped,
    });
    await release(system, { dryRun: true });
    const done = commands(runs);
    expect(done).not.toContain("npm run verify");
    expect(logs).toContain(
      "  already verified at 2026-12-17T08:00:00.000Z on abc123 (same tree, dependencies, Node and Electron): not run again; --verify forces it"
    );
    for (const line of [
      "npx electron-vite build",
      "npx handijit-desktop check-deps",
      "npx handijit-desktop smoke --app /p/dist/mac-arm64/Han Dijit Ornek.app/Contents/MacOS/Han Dijit Ornek --activation",
    ])
      expect(done).toContain(line);
    expect(
      done.some(
        (line) => line.includes("--describe-fuses") || line.startsWith("/node")
      )
    ).toBe(true);

    const forced = setup({ env: { HOME: "/h" }, run: git, files: stamped });
    await release(forced.system, { dryRun: true, forceVerify: true });
    expect(commands(forced.runs)).toContain("npm run verify");
  });

  test("should smoke test the x64 program on an Intel Mac", async () => {
    const { system, runs } = setup({ arch: "x64" });
    await release(system, { dryRun: true });
    expect(commands(runs)).toContain(
      "npx handijit-desktop smoke --app /p/dist/mac/Han Dijit Ornek.app/Contents/MacOS/Han Dijit Ornek --activation"
    );
  });

  test("should allow a dirty tree and an undated entry in a dry run", async () => {
    const { system, logs } = setup({
      files: { "/p/CHANGELOG.md": "## 1.0.0 (yayımlanmadı)\n\n- x\n" },
      run: (call) =>
        call.command === "git" ? { stdout: " M src/x.ts\n" } : undefined,
    });
    await release(system, { dryRun: true });
    expect(logs).toContain(
      "  ! the git tree is not clean (allowed in a dry run)"
    );
  });

  test("should sign, notarize, upload in order and record drafts", async () => {
    const { system, runs, fetched, logs } = setup({
      env: { ...SIGNED, RELEASE_SSH_HOST: "deploy" },
      statuses: [201, 409, 201],
      run: (call) =>
        call.command === "ssh" && call.args.at(-1)?.startsWith("mkdir")
          ? { stdout: "old.exe\n" }
          : undefined,
    });
    await release(system, { dryRun: false });
    const done = commands(runs);
    expect(done).toContain(
      `codesign --sign Han Dijit (TEAM) --timestamp /p/dist/${SLUG}-1.0.0-mac-arm64.dmg`
    );
    expect(
      done.filter((line) => line.startsWith("xcrun notarytool submit"))
    ).toHaveLength(2);
    expect(
      runs.find((call) => call.args[0] === "electron-builder")?.options?.env
    ).toMatchObject({
      CSC_NAME: "Han Dijit (TEAM)",
      CSC_IDENTITY_AUTO_DISCOVERY: "true",
    });
    const uploads = done.filter((line) => line.startsWith("scp"));
    expect(uploads).toHaveLength(10);
    expect(uploads.at(-1)).toContain(
      `deploy:/opt/downloads/${SLUG}/.latest.yml.uploading`
    );
    expect(done).toContain(
      `ssh ${SSH_OPTIONS.join(" ")} deploy mv -f '/opt/downloads/${SLUG}/.latest.yml.uploading' '/opt/downloads/${SLUG}/.channel/1.0.0/latest.yml'`
    );
    // The file the installed programs read is left alone.
    expect(done.some((line) => line.endsWith(`/${SLUG}/latest.yml'`))).toBe(
      false
    );
    expect(fetched.map((call) => call.url)).toEqual(
      Array(3).fill(
        `https://api.handijit.com/api/release/products/${SLUG}/releases`
      )
    );
    expect(fetched[0]?.init?.headers).toEqual({
      "Content-Type": "application/json",
      "X-Release-Token": "t",
    });
    expect(logs).toContain(
      "  macos/x64: already recorded (409), left as it is"
    );
    expect(logs.at(-1)).toMatch(
      /publish it in the Han Dijit panel.*publish-channel/
    );
  });

  test("should take the identity from CSC_NAME and accept a CDN without a length", async () => {
    const { system, runs, logs } = setup({
      env: { ...SIGNED, CSC_NAME: "Developer ID Application: Other (X)" },
      run: (call) =>
        call.command === "curl"
          ? {
              stdout: call.args.at(-1)?.endsWith(".zip")
                ? ""
                : "HTTP/2 200\r\n",
            }
          : undefined,
    });
    await release(system, { dryRun: false });
    expect(commands(runs).some((line) => line.startsWith("security"))).toBe(
      false
    );
    expect(commands(runs)).toContain(
      `codesign --sign Other (X) --timestamp /p/dist/${SLUG}-1.0.0-mac-x64.dmg`
    );
    expect(
      logs.some((line) => line.endsWith("(no Content-Length through the CDN)"))
    ).toBe(true);
  });

  test.each<[string, Setup, boolean, RegExp]>([
    ["off a Mac", { platform: "linux" }, true, /owner's Mac/],
    [
      "without a verify script",
      {
        files: {
          "/p/package.json": JSON.stringify({ ...PACKAGE, scripts: undefined }),
        },
      },
      true,
      /no `verify` script/,
    ],
    [
      "when the program's verify fails",
      {
        run: (call: RunCall) =>
          call.command === "npm" ? { status: 1 } : undefined,
      },
      true,
      /npm run failed \(exit 1\)/,
    ],
    [
      "with a CHANGELOG of another version",
      { files: { "/p/CHANGELOG.md": "## 0.9.0 (2026-12-01)\n\n- x\n" } },
      true,
      /newest CHANGELOG entry is 0.9.0/,
    ],
    [
      "with a dirty tree",
      {
        env: SIGNED,
        run: (call) => (call.command === "git" ? { stdout: "M x" } : undefined),
      },
      false,
      /not clean/,
    ],
    ["unsigned", {}, false, /never released unsigned/],
    [
      "without the notary key",
      { env: { DESKTOP_MAC_SIGN: "1" } },
      true,
      /not set: APPLE_API_KEY, APPLE_API_KEY_ID, APPLE_API_ISSUER/,
    ],
    [
      "without the key file",
      { env: SIGNED, files: { "/keys/k.p8": null } },
      true,
      /key file/,
    ],
    [
      "without an identity",
      {
        env: SIGNED,
        run: (call) =>
          call.command === "security" ? { stdout: "0 identities" } : undefined,
      },
      true,
      /No Developer ID/,
    ],
    [
      "with a missing artifact",
      { files: { [`/p/dist/${SLUG}-1.0.0-win-x64.exe`]: null } },
      true,
      /did not produce: ornek-program-1.0.0-win-x64.exe/,
    ],
    ["with one macOS app", { apps: ["mac-arm64"] }, true, /found 1/],
    [
      "with a publisher",
      {
        files: {
          "/p/dist/win-unpacked/resources/app-update.yml": `url: ${FEED}\npublisherName: X\n`,
        },
      },
      true,
      /names a publisher/,
    ],
    [
      "with another feed",
      {
        files: {
          "/p/dist/win-unpacked/resources/app-update.yml": "url: https://x/\n",
        },
      },
      true,
      /does not point at/,
    ],
    [
      "with a channel file of another version",
      { files: { "/p/dist/latest.yml": channelFile([], "0.9.0") } },
      true,
      /another version/,
    ],
    [
      "with a checksum mismatch",
      {
        files: {
          "/p/dist/latest.yml":
            "version: 1.0.0\nfiles:\n  - url: ornek-program-1.0.0-win-x64.exe\n    sha512: no\n    size: 1\n",
        },
      },
      true,
      /does not match/,
    ],
    [
      "over a published file",
      {
        env: SIGNED,
        run: (call) =>
          call.command === "ssh"
            ? { stdout: `${SLUG}-1.0.0-mac-x64.dmg\n` }
            : undefined,
      },
      false,
      /already published/,
    ],
    [
      "without the token",
      { env: { ...SIGNED, RELEASE_API_TOKEN: " " } },
      false,
      /RELEASE_API_TOKEN is not set/,
    ],
    [
      "without any token",
      { env: { ...SIGNED, RELEASE_API_TOKEN: undefined } },
      false,
      /RELEASE_API_TOKEN is not set/,
    ],
    [
      "when the CDN answers another length",
      {
        env: SIGNED,
        run: (call) =>
          call.command === "curl"
            ? { stdout: "content-length: 1\r\n" }
            : undefined,
      },
      false,
      /answers 1 bytes/,
    ],
    [
      "when the endpoint refuses",
      { env: SIGNED, statuses: [500] },
      false,
      /answered 500/,
    ],
    [
      "when a fuse is wrong",
      {
        run: (call) => (call.command === "/node" ? { stdout: "" } : undefined),
      },
      true,
      /RunAsNode not Disabled/,
    ],
    [
      "when a command fails",
      {
        run: (call) =>
          call.args[0] === "electron-vite" ? { status: 1 } : undefined,
      },
      true,
      /npx electron-vite failed \(exit 1\)/,
    ],
  ])("should stop %s", async (_name, options, dryRun, message) => {
    await expect(release(setup(options).system, { dryRun })).rejects.toThrow(
      message
    );
  });

  test("should print a quiet command's errors before failing", async () => {
    const { system, errors } = setup({
      run: (call) =>
        call.command === "git"
          ? { status: 128, stderr: "not a git repository\n" }
          : undefined,
    });
    await expect(release(system, { dryRun: true })).rejects.toThrow(
      /git status failed \(exit 128\)/
    );
    expect(errors).toEqual(["not a git repository"]);
  });
});
