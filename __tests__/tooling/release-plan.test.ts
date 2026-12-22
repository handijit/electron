import { describe, expect, test } from "vitest";

import {
  channelFileText,
  channelOf,
  checkVersion,
  compareReleases,
  crossCheckChannelFiles,
  parseChangelog,
  parseChannelFile,
  planUpload,
  releaseFiles,
  releaseRecords,
} from "../../lib/tooling/release-plan";

const SLUG = "oto-servis";
const changelog = (top: string) =>
  `# Değişiklikler\n\n${top}\n\n## 0.9.0 (2026-12-01)\n\n- eski\n\n## Not a version heading\n\nignored\n`;

describe("parseChangelog", () => {
  test("should read the entries newest first, dated or not", () => {
    expect(parseChangelog(changelog("## 1.0.0 (yayımlanmadı)\n\n- x"))).toEqual(
      [
        { version: "1.0.0", date: null, body: "- x" },
        { version: "0.9.0", date: "2026-12-01", body: "- eski" },
      ]
    );
  });
});

describe("checkVersion", () => {
  test("should take the newest dated entry with notes and name the channel", () => {
    expect(
      checkVersion({
        version: "1.0.0",
        changelog: changelog("## 1.0.0 (2026-12-20)\n\n- x"),
      })
    ).toEqual({ ok: true, channel: "stable", notes: "- x" });
    expect(
      checkVersion({
        version: "1.1.0-beta.1",
        changelog: changelog("## 1.1.0-beta.1 (2026-12-20)\n\n- x"),
      })
    ).toMatchObject({ ok: true, channel: "beta" });
  });

  test("should refuse an undated entry unless it is a dry run", () => {
    const text = changelog("## 1.0.0 (yayımlanmadı)\n\n- x");
    expect(checkVersion({ version: "1.0.0", changelog: text })).toMatchObject({
      ok: false,
    });
    expect(
      checkVersion({ version: "1.0.0", changelog: text, requireDate: false })
    ).toMatchObject({
      ok: true,
    });
  });

  test.each([
    [
      "another version on top",
      "1.0.0",
      changelog("## 1.0.1 (2026-12-20)\n\n- x"),
    ],
    ["no notes", "1.0.0", changelog("## 1.0.0 (2026-12-20)")],
    ["a bad version", "1.0", changelog("## 1.0 (2026-12-20)\n\n- x")],
    ["no entry", "1.0.0", "# Değişiklikler\n"],
    [
      "a version twice",
      "1.0.0",
      "## 1.0.0 (2026-12-20)\n\n- x\n\n## 1.0.0 (2026-12-01)\n\n- y\n",
    ],
  ])("should refuse %s", (_name, version, text) => {
    expect(checkVersion({ version, changelog: text })).toMatchObject({
      ok: false,
    });
  });
});

describe("the upload", () => {
  const { artifacts, channelFiles } = releaseFiles(SLUG, "1.0.0", "stable");

  test("should name beta channel files for a beta", () => {
    expect(releaseFiles(SLUG, "1.0.0-beta.1", "beta").channelFiles).toEqual([
      "beta-mac.yml",
      "beta.yml",
    ]);
  });

  test("should put the artifacts first and leave the channel files waiting", () => {
    const plan = planUpload({
      version: "1.0.0",
      artifacts,
      channelFiles,
      remoteDir: "/r",
      publicUrl: "https://x",
      existing: [],
    });
    if (!plan.ok) throw new Error("plan refused");
    const uploads = plan.steps
      .filter((item) => item.kind === "upload")
      .map((item) => item.file);
    expect(uploads.slice(-2)).toEqual(["latest-mac.yml", "latest.yml"]);
    expect(plan.steps[0]).toEqual({
      kind: "upload",
      file: `${SLUG}-1.0.0-mac-arm64.dmg`,
      temp: `/r/.${SLUG}-1.0.0-mac-arm64.dmg.uploading`,
      remote: `/r/${SLUG}-1.0.0-mac-arm64.dmg`,
    });
    expect(plan.steps.at(-1)).toEqual({
      kind: "upload",
      file: "latest.yml",
      temp: "/r/.latest.yml.uploading",
      remote: "/r/.channel/1.0.0/latest.yml",
    });
    // Nothing of the release lands where the installed programs look.
    expect(
      plan.steps.some(
        (item) => item.kind === "upload" && item.remote === "/r/latest.yml"
      )
    ).toBe(false);
  });

  test("should never overwrite a published file", () => {
    const plan = planUpload({
      version: "1.0.0",
      artifacts,
      channelFiles,
      remoteDir: "/r",
      publicUrl: "https://x/",
      existing: [`${SLUG}-1.0.0-win-x64.exe`, "latest.yml"],
    });
    expect(plan).toEqual({
      ok: false,
      errors: [
        `${SLUG}-1.0.0-win-x64.exe is already published; release a higher version`,
      ],
    });
  });
});

describe("versions", () => {
  test("should name a version's channel", () => {
    expect(["1.0.0", "1.0.0-beta.2", "1.0"].map(channelOf)).toEqual([
      "stable",
      "beta",
      null,
    ]);
  });

  test.each([
    ["1.2.2", "1.3.0", -1],
    ["1.10.0", "1.9.9", 1],
    ["1.3.0", "1.3.0", 0],
    ["1.3.0-beta.2", "1.3.0-beta.10", -1],
    ["1.3.0-beta.2", "1.3.0", -1],
  ])("should order %s and %s", (first, second, order) => {
    expect(compareReleases(first, second)).toBe(order);
  });
});

describe("channel files and records", () => {
  const zip = `${SLUG}-1.0.0-mac-arm64.zip`;
  const yml = [
    "version: '1.0.0'",
    "files:",
    `  - url: ${zip}`,
    "    sha512: abc",
    "    size: 10",
    "    blockMapSize: 3",
    "  - url: half.zip",
    "    note: ignored",
    `path: ${zip}`,
    "",
  ].join("\n");

  test("should read the version and the whole file entries", () => {
    expect(parseChannelFile(yml)).toEqual({
      version: "1.0.0",
      files: [{ url: zip, sha512: "abc", size: 10 }],
    });
  });

  test("should write what it reads", () => {
    const content = {
      version: "1.0.0",
      files: [
        { url: "a.zip", sha512: "x==", size: 10 },
        { url: "b.zip", sha512: "y==", size: 11 },
      ],
    };
    const text = channelFileText(content, "2026-12-23T00:00:00.000Z");
    expect(parseChannelFile(text)).toEqual(content);
    expect(text).toContain("\npath: a.zip\nsha512: x==\nreleaseDate: '2026-");
  });

  test("should cross-check the channel file with what was built", () => {
    const channelFile = parseChannelFile(yml);
    expect(
      crossCheckChannelFiles([channelFile], {
        [zip]: { sha512: "abc", size: 10 },
      })
    ).toEqual([]);
    expect(
      crossCheckChannelFiles([channelFile], {
        [zip]: { sha512: "abd", size: 10 },
      })
    ).toEqual([`${zip} does not match its channel file`]);
    expect(crossCheckChannelFiles([channelFile], {})).toEqual([
      `${zip} is in a channel file but was not built`,
    ]);
  });

  test("should record the dmgs and the exe, one draft per platform", () => {
    const { artifacts } = releaseFiles(SLUG, "1.0.0", "stable");
    const checksums = Object.fromEntries(
      artifacts.map((file) => [file, { sha512: "s", size: 1 }])
    );
    const records = releaseRecords({
      slug: SLUG,
      version: "1.0.0",
      channel: "stable",
      publicUrl: "https://indir.handijit.com/x",
      notes: "- n",
      checksums,
    });
    expect(records.map((record) => `${record.os}/${record.arch}`)).toEqual([
      "macos/arm64",
      "macos/x64",
      "windows/x64",
    ]);
    expect(records[2]).toEqual({
      version: "1.0.0",
      channel: "stable",
      os: "windows",
      arch: "x64",
      fileUrl: `https://indir.handijit.com/x/${SLUG}-1.0.0-win-x64.exe`,
      fileSize: 1,
      sha512: "s",
      releaseNotes: "- n",
    });
    expect(() =>
      releaseRecords({
        slug: SLUG,
        version: "1.0.0",
        channel: "stable",
        publicUrl: "x/",
        notes: "",
        checksums: {},
      })
    ).toThrow(/no checksum/);
  });
});
