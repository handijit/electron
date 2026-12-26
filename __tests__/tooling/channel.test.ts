import { describe, expect, test } from "vitest";

import { publishChannel, rollbackChannel } from "../../lib/tooling/cli/channel";
import { SSH_OPTIONS } from "../../lib/tooling/cli/host";
import { channelFileText } from "../../lib/tooling/release-plan";
import { fakeSystem, PACKAGE } from "../helpers/fake-system";

const SLUG = "ornek-program";
const DIR = `/opt/downloads/${SLUG}`;
const FEED = `https://indir.handijit.com/${SLUG}/`;
const DAY = "2026-12-23T00:00:00.000Z";
const file = (version: string, end: string) => `${SLUG}-${version}-${end}`;
const entry = (url: string) => ({ url, sha512: `sha-${url}`, size: 7 });
const feed = (version: string, ...ends: string[]) =>
  channelFileText(
    { version, files: ends.map((end) => entry(file(version, end))) },
    DAY
  );
const mac = (version: string) => feed(version, "mac-x64.zip", "mac-arm64.zip");
const win = (version: string) => feed(version, "win-x64.exe");

type Setup = {
  readonly live?: string | null;
  readonly published?: (platform: string) => string | null;
  readonly host?: Record<string, string>;
  /** What the outside sees instead of what was written. */
  readonly seen?: string;
  /** A file changed on the host since the build. */
  readonly changed?: string;
};

/** A download host in memory behind `ssh` and `curl`. */
const setup = ({
  live = "0.9.0",
  published = () => "1.0.0",
  host = {},
  seen,
  changed,
}: Setup = {}) => {
  const disk = new Map(
    Object.entries({
      ...(live === null
        ? {}
        : {
            [`${DIR}/latest-mac.yml`]: mac(live),
            [`${DIR}/latest.yml`]: win(live),
          }),
      [`${DIR}/.channel/1.0.0/latest-mac.yml`]: mac("1.0.0"),
      [`${DIR}/.channel/1.0.0/latest.yml`]: win("1.0.0"),
      ...host,
    })
  );
  const asked: string[] = [];
  const hosts: string[] = [];
  const fake = fakeSystem({
    files: { "/p/package.json": JSON.stringify(PACKAGE) },
    run: ({ command, args }) => {
      const last = args.at(-1) as string;
      if (command === "curl")
        return { stdout: seen ?? disk.get(DIR + "/" + last.split("/").at(-1)) };
      hosts.push(args.at(-2) as string);
      const paths = [...last.matchAll(/'([^']+)'/g)].map(
        (match) => match[1] as string
      );
      if (last.startsWith("cat")) {
        const text = disk.get(paths[0] as string);
        return text === undefined && !last.includes("|| true")
          ? { status: 1, stderr: "No such file" }
          : { stdout: text ?? "" };
      }
      if (last.startsWith("test -f")) {
        const name = (paths[0] as string).split("/").at(-1) as string;
        return {
          stdout: `7\n${name === changed ? "other" : `sha-${name}`}`,
        };
      }
      const [, bytes] = /^echo (\S+) \| base64 -d/.exec(last) as string[];
      disk.set(
        paths[2] as string,
        Buffer.from(bytes as string, "base64").toString()
      );
      return {};
    },
    fetch: async (url) => {
      asked.push(url);
      const query = new URL(url).searchParams;
      const version = published(`${query.get("os")}/${query.get("arch")}`);
      return version === null
        ? new Response("{}", { status: 404 })
        : new Response(JSON.stringify({ latestVersion: version }));
    },
  });
  return { ...fake, disk, asked, hosts };
};

test("both commands give up a connection that dies in silence", async () => {
  const published = setup();
  await publishChannel(published.system);
  const rolled = setup({
    live: "1.0.0",
    host: {
      [`${DIR}/.channel/0.9.0/latest-mac.yml`]: mac("0.9.0"),
      [`${DIR}/.channel/0.9.0/latest.yml`]: win("0.9.0"),
    },
  });
  rollbackChannel(rolled.system, { to: "0.9.0" });
  for (const { runs } of [published, rolled]) {
    const remote = runs.filter(({ command }) => command !== "curl");
    expect(remote.length).toBeGreaterThan(3);
    for (const { args } of remote)
      expect(args.slice(0, SSH_OPTIONS.length)).toEqual(SSH_OPTIONS);
  }
});

describe("publishChannel", () => {
  test("should put the waiting channel files in place once the panel publishes", async () => {
    const { system, disk, asked, hosts, logs } = setup();
    await publishChannel(system);
    expect(asked).toEqual(
      ["os=macos&arch=arm64", "os=macos&arch=x64", "os=windows&arch=x64"].map(
        (query) =>
          `https://api.handijit.com/api/public/products/${SLUG}/update-policy?${query}&channel=stable`
      )
    );
    expect(disk.get(`${DIR}/latest-mac.yml`)).toBe(mac("1.0.0"));
    expect(disk.get(`${DIR}/latest.yml`)).toBe(win("1.0.0"));
    expect(new Set(hosts)).toEqual(new Set(["contabo"]));
    expect(logs).toContain(`  ${FEED}latest.yml -> 1.0.0`);
  });

  test("should publish a program's first release and a named version", async () => {
    const { system, disk } = setup({ live: null });
    await publishChannel(system, { version: "1.0.0" });
    expect(disk.get(`${DIR}/latest.yml`)).toBe(win("1.0.0"));
  });

  test.each<[string, Setup, RegExp]>([
    [
      "a draft on one platform",
      { published: (at) => (at === "windows/x64" ? "0.9.0" : "1.0.0") },
      /windows\/x64: the panel publishes 0.9.0, not 1.0.0/,
    ],
    [
      "a program with nothing published",
      { published: () => null },
      /macos\/arm64: the panel publishes nothing/,
    ],
    [
      "waiting files of another version",
      { host: { [`${DIR}/.channel/1.0.0/latest.yml`]: win("0.9.0") } },
      /are not 1.0.0's/,
    ],
    [
      "waiting files that name nothing",
      { host: { [`${DIR}/.channel/1.0.0/latest.yml`]: "version: 1.0.0\n" } },
      /are not 1.0.0's/,
    ],
    [
      "a file changed on the host",
      { changed: file("1.0.0", "mac-x64.zip") },
      /mac-x64.zip does not match its channel file/,
    ],
    [
      "a channel already above it",
      { live: "1.1.0" },
      /already names 1.1.0: rollback-channel/,
    ],
  ])("should refuse %s and leave the channel", async (_name, options, why) => {
    const { system, disk } = setup(options);
    const before = disk.get(`${DIR}/latest-mac.yml`);
    await expect(publishChannel(system)).rejects.toThrow(why);
    expect(disk.get(`${DIR}/latest-mac.yml`)).toBe(before);
  });

  test("should refuse a version whose channel files never waited", async () => {
    const { system } = setup({ published: () => "0.9.0" });
    await expect(publishChannel(system, { version: "0.9.0" })).rejects.toThrow(
      /ssh -o failed/
    );
    await expect(publishChannel(system, { version: "1.0" })).rejects.toThrow(
      /not a release version: 1.0/
    );
  });

  test("should say when the outside sees something else", async () => {
    const { system } = setup({ seen: "old" });
    await expect(publishChannel(system)).rejects.toThrow(
      /latest-mac.yml does not answer what was written/
    );
  });
});

describe("rollbackChannel", () => {
  test("should write the channel files anew from the earlier version's files", () => {
    const { system, disk, logs } = setup({ live: "1.0.0" });
    rollbackChannel(system, { to: "0.9.0" });
    const at = (text: string) =>
      text.replace(/releaseDate: .*/, "releaseDate: x");
    expect(at(disk.get(`${DIR}/latest-mac.yml`) as string)).toBe(
      at(mac("0.9.0"))
    );
    expect(at(disk.get(`${DIR}/latest.yml`) as string)).toBe(at(win("0.9.0")));
    expect(logs.at(-1)).toMatch(/Withdraw the newer version in the panel/);
  });

  test("should write a lost channel file, but never go forward", () => {
    const lost = setup({ live: null });
    rollbackChannel(lost.system, { to: "0.9.0" });
    expect(lost.disk.has(`${DIR}/latest.yml`)).toBe(true);
    expect(() =>
      rollbackChannel(setup({ live: "0.8.0" }).system, { to: "0.9.0" })
    ).toThrow(/below 0.9.0: publish-channel goes forward/);
  });
});
