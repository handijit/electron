import { describe, expect, test } from "vitest";

import { FinalError, persist, SSH_OPTIONS } from "../../lib/tooling/cli/host";
import { release } from "../../lib/tooling/cli/release";
import { EXPECTED_FUSE_STATES } from "../../lib/tooling/fuses";
import { releaseFiles } from "../../lib/tooling/release-plan";
import type { RunCall } from "../helpers/fake-system";
import { fakeSystem, PACKAGE } from "../helpers/fake-system";

const SLUG = "ornek-program";
const { artifacts } = releaseFiles(SLUG, "1.0.0", "stable");
const DIR = `/opt/downloads/${SLUG}`;
const channelFile = (files: readonly string[]) =>
  [
    "version: 1.0.0",
    "files:",
    ...files.flatMap((file) => [
      `  - url: ${file}`,
      `    sha512: sha-${file}`,
      `    size: ${String(file.length)}`,
    ]),
  ].join("\n");

type Down = (call: RunCall) => "before" | "after" | undefined;

/** A signed release against a download host in memory; `down` drops the connection at a command. */
const setup = () => {
  const host = new Map<string, string>();
  const state: { tree: string; down: Down; fetches: (number | Error)[] } = {
    tree: "t1",
    down: () => undefined,
    fetches: [],
  };
  const onHost = (command: string): string | undefined => {
    if (command.startsWith("mkdir"))
      return [...host.keys()].map((path) => path.split("/").at(-1)).join("\n");
    const [from = "", to = ""] = [...command.matchAll(/'([^']+)'/gu)].map(
      ([, path]) => path
    );
    if (command.startsWith("mv")) {
      host.set(to, host.get(from) as string);
      host.delete(from);
      return "";
    }
    if (command.includes("echo there")) return host.has(from) ? "there\n" : "";
    const text = host.get(from);
    return text === undefined
      ? undefined
      : `${String(text.length)}\nsha-${text}`;
  };
  const fake = fakeSystem({
    env: {
      HOME: "/h",
      DESKTOP_MAC_SIGN: "1",
      APPLE_API_KEY: "/k.p8",
      APPLE_API_KEY_ID: "kid",
      APPLE_API_ISSUER: "iss",
      CSC_NAME: "Developer ID Application: H (T)",
      RELEASE_API_TOKEN: "t",
    },
    files: {
      "/p/package.json": JSON.stringify(PACKAGE),
      "/p/CHANGELOG.md": "## 1.0.0 (2026-12-20)\n\n- İlk sürüm\n",
      "/k.p8": "",
      ...Object.fromEntries(artifacts.map((file) => [`/p/dist/${file}`, file])),
      "/p/dist/latest-mac.yml": channelFile(
        artifacts.filter((file) => file.endsWith(".zip"))
      ),
      "/p/dist/latest.yml": channelFile([`${SLUG}-1.0.0-win-x64.exe`]),
      "/p/dist/mac-arm64/Han Dijit Ornek.app": "",
      "/p/dist/mac/Han Dijit Ornek.app": "",
      "/p/dist/win-unpacked/resources/app-update.yml": `url: https://indir.handijit.com/${SLUG}/\n`,
    },
    dirs: { "/p/dist": ["mac-arm64", "mac"] },
    run: (call) => {
      const { args, command } = call;
      if (command === "git" && args[0] === "rev-parse")
        return { stdout: args[1] === "HEAD" ? "c1" : state.tree };
      if (command === "/node")
        return {
          stdout: Object.entries(EXPECTED_FUSE_STATES)
            .map(([fuse, value]) => `${fuse} is ${value}`)
            .join("\n"),
        };
      if (!["ssh", "scp", "curl"].includes(command)) return undefined;
      const down = state.down(call);
      if (down === "before") return { status: 255 };
      let stdout: string | undefined = "";
      if (command === "ssh") stdout = onHost(String(args.at(-1)));
      if (command === "scp")
        host.set(
          String(args.at(-1)).split(":")[1] as string,
          fake.files.get(String(args.at(-2))) as string
        );
      if (down === "after" || stdout === undefined) return { status: 255 };
      return { stdout };
    },
    fetch: async () => {
      const next = state.fetches.shift() ?? 201;
      if (next instanceof Error) throw next;
      return new Response("", { status: next });
    },
  });
  const count = (command: string, arg = "") =>
    fake.runs.filter(
      (call) =>
        call.command === command && call.args.some((each) => each.includes(arg))
    ).length;
  const run = (options: { forceVerify?: boolean } = {}) =>
    release(fake.system, { dryRun: false, ...options });
  return { ...fake, host, state, count, run };
};

/** The connection is gone from the n-th upload on. */
const goneFrom = (index: number): Down => {
  let seen = 0;
  return ({ command }) => {
    if (command === "scp") seen += 1;
    return seen >= index ? "before" : undefined;
  };
};

describe("a release cut while it uploads", () => {
  test("should go on where it was, with the files already signed", async () => {
    const { count, host, logs, run, state } = setup();
    state.down = goneFrom(3);
    await expect(run()).rejects.toThrow(/-o failed \(exit 255\)/u);
    expect(count("npx", "--publish")).toBe(1);
    const sent = count("scp");
    expect(host.size).toBe(2);

    state.down = () => undefined;
    await run();
    // One build and one signature in all.
    expect(count("npx", "--publish")).toBe(1);
    expect(count("xcrun", "submit")).toBe(2);
    expect(logs).toContain(
      "\n> Build: the signed files of the release that was cut are taken as they are"
    );
    expect(logs).toContain(
      `  there   ${DIR}/${String(artifacts[0])} (the same file)`
    );
    expect(count("scp") - sent).toBe(artifacts.length - 2 + 2);
    expect(host.get(`${DIR}/.channel/1.0.0/latest.yml`)).toContain("1.0.0");
    for (const file of artifacts) expect(host.get(`${DIR}/${file}`)).toBe(file);
  });

  test("should wait a short drop out, also one that comes after the rename", async () => {
    const { count, host, logs, run, runs, state } = setup();
    const drops: ("before" | "after")[] = ["after", "before"];
    state.down = ({ args, command }) =>
      command === "ssh" && String(args.at(-1)).startsWith("mv -n")
        ? drops.shift()
        : undefined;
    state.fetches = [new Error("fetch failed"), 409];
    await run();
    expect(count("scp")).toBe(artifacts.length + 2 + 1);
    expect(host.get(`${DIR}/${String(artifacts[0])}`)).toBe(artifacts[0]);
    expect(logs).toContain(
      `  ! upload of ${String(artifacts[0])}: ssh -o failed (exit 255); again in 5 s`
    );
    expect(logs).toContain(
      "  ! the release record: fetch failed; again in 5 s"
    );
    // The tries after a drop too: a connection that dies in silence is given up.
    const remote = runs.filter(({ command }) => /^(?:ssh|scp)$/u.test(command));
    expect(remote.length).toBeGreaterThan(artifacts.length * 2);
    for (const { args } of remote)
      expect(args.slice(0, SSH_OPTIONS.length)).toEqual(SSH_OPTIONS);
  });

  test("should never write over another file that came in place meanwhile", async () => {
    const { host, run, state } = setup();
    const target = `${DIR}/${String(artifacts[0])}`;
    state.down = ({ command }) => {
      if (command !== "scp" || host.has(target)) return undefined;
      host.set(target, "another");
      return "before";
    };
    await expect(run()).rejects.toThrow(/is another file: not overwritten/u);
    expect(host.get(target)).toBe("another");
  });

  test.each<[string, (made: ReturnType<typeof setup>) => void, boolean?]>([
    ["the content changed", ({ state }) => void (state.tree = "t2")],
    [
      "a signed file changed",
      ({ files }) => void files.set(`/p/dist/${String(artifacts[0])}`, "x"),
    ],
    [
      "a signed file is gone",
      ({ files }) => void files.delete(`/p/dist/${String(artifacts[0])}`),
    ],
    ["the verify is asked for", () => undefined, true],
  ])(
    "should build again when %s",
    async (_name, change, forceVerify = false) => {
      const made = setup();
      made.state.down = goneFrom(1);
      await expect(made.run()).rejects.toThrow();
      const built = made.count("npx", "--publish");
      made.state.down = () => undefined;
      change(made);
      await made.run({ forceVerify }).catch(() => undefined);
      expect(made.count("npx", "--publish")).toBe(built + 1);
    }
  );
});

describe("persist", () => {
  test("should give up after its last wait, and at once on a final refusal", async () => {
    const { system } = fakeSystem();
    let tries = 0;
    await expect(
      persist(system, "x", () => {
        tries += 1;
        throw "no text";
      })
    ).rejects.toBe("no text");
    expect(tries).toBe(6);
    expect(system.now()).toBe(230_000);
    await expect(
      persist(system, "x", () => {
        tries += 1;
        throw new FinalError("never");
      })
    ).rejects.toThrow("never");
    expect(tries).toBe(7);
  });
});
