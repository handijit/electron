import { describe, expect, test } from "vitest";

import {
  toUpdateInfo,
  toUpdateProgress,
} from "../../lib/update/update-info.helper";

const FEED = "https://indir.handijit.com/ornek/";

describe("toUpdateInfo", () => {
  test("should read a complete Windows feed entry", () => {
    expect(
      toUpdateInfo(
        {
          version: "1.5.0",
          releaseDate: "2026-11-10T09:00:00Z",
          releaseNotes: "<p>Faster <b>start</b></p>\n\n\n\n<script>x</script>",
          files: [
            { url: "app-1.5.0-win-arm64.exe", size: 10 },
            { url: "app-1.5.0-win-x64.exe", size: 20 },
            { url: "app-1.5.0-win-x64.exe.blockmap", size: 1 },
          ],
        },
        "win32",
        "x64",
        FEED
      )
    ).toEqual({
      version: "1.5.0",
      releaseDate: "2026-11-10T09:00:00.000Z",
      releaseNotes: "Faster start\n\nx",
      sizeBytes: 20,
      installerUrl: "https://indir.handijit.com/ornek/app-1.5.0-win-x64.exe",
    });
  });

  test("should take the zip on macOS, the first one when none names the architecture", () => {
    expect(
      toUpdateInfo(
        {
          version: "1.5.0",
          files: [
            { url: "app.dmg", size: 99 },
            { url: "app-universal.zip", size: 30 },
            "not a file",
          ],
        },
        "darwin",
        "arm64",
        FEED
      )?.sizeBytes
    ).toBe(30);
  });

  test("2.0: should name the installer on the feed: the exe, the arch's dmg, else the zip", () => {
    const info = (files: unknown, platform = "darwin", feed = FEED) =>
      toUpdateInfo({ version: "1.5.0", files }, platform, "arm64", feed)
        ?.installerUrl;
    expect(
      info([
        { url: "app-1.5.0-mac-arm64.zip" },
        { url: "app-1.5.0-mac-x64.dmg" },
        { url: "app-1.5.0-mac-arm64.dmg" },
      ])
    ).toBe("https://indir.handijit.com/ornek/app-1.5.0-mac-arm64.dmg");
    expect(info([{ url: "app-1.5.0-mac-arm64.zip" }])).toBe(
      "https://indir.handijit.com/ornek/app-1.5.0-mac-arm64.zip"
    );
    // A feed URL without its trailing slash names the same folder.
    expect(
      info([{ url: "a b.dmg" }], "darwin", "https://indir.handijit.com/ornek")
    ).toBe("https://indir.handijit.com/ornek/a%20b.dmg");
    expect(info([{ url: "app.zip" }], "win32")).toBeNull();
    expect(info(undefined)).toBeNull();
    // Never another site, whatever the feed says.
    expect(info([{ url: "https://evil.example/app.dmg" }])).toBeNull();
    expect(info([{ url: "//evil.example/app.dmg" }])).toBeNull();
    expect(info([{ url: "https://[bad.dmg" }])).toBeNull();
    expect(info([{ url: "https://indir.handijit.com/ornek/x.dmg" }])).toBe(
      "https://indir.handijit.com/ornek/x.dmg"
    );
  });

  test("should join a list of notes and drop empty ones", () => {
    expect(
      toUpdateInfo(
        {
          version: "1.5.0",
          releaseNotes: [{ note: "One" }, { note: null }, "x", { note: "Two" }],
        },
        "win32",
        "x64",
        FEED
      )?.releaseNotes
    ).toBe("One\n\nTwo");
  });

  test("should leave out what the feed does not say", () => {
    expect(
      toUpdateInfo(
        {
          version: "1.5.0",
          releaseDate: "not a date",
          releaseNotes: "  ",
          files: [{ url: "app.exe", size: 0 }],
        },
        "win32",
        "x64",
        FEED
      )
    ).toEqual({
      version: "1.5.0",
      releaseDate: null,
      releaseNotes: null,
      sizeBytes: null,
      installerUrl: "https://indir.handijit.com/ornek/app.exe",
    });
    expect(
      toUpdateInfo({ version: "1.5.0", releaseDate: 5 }, "win32", "x64", FEED)
    ).toEqual({
      version: "1.5.0",
      releaseDate: null,
      releaseNotes: null,
      sizeBytes: null,
      installerUrl: null,
    });
    expect(
      toUpdateInfo({ version: "1.5.0", files: [] }, "win32", "x64", FEED)
        ?.sizeBytes
    ).toBeNull();
  });

  test("should shorten very long notes", () => {
    const notes = toUpdateInfo(
      { version: "1.5.0", releaseNotes: "a".repeat(5000) },
      "win32",
      "x64",
      FEED
    )?.releaseNotes;
    expect(notes).toHaveLength(4000);
  });

  test("should refuse what is not a version", () => {
    expect(toUpdateInfo({ version: "v1" }, "win32", "x64", FEED)).toBeNull();
    expect(toUpdateInfo(null, "win32", "x64", FEED)).toBeNull();
  });
});

describe("toUpdateProgress", () => {
  test("should keep every number in range", () => {
    expect(
      toUpdateProgress({
        percent: 120,
        transferred: 5,
        total: Number.NaN,
        bytesPerSecond: -3,
      })
    ).toEqual({
      percent: 100,
      transferredBytes: 5,
      totalBytes: 0,
      bytesPerSecond: 0,
    });
    expect(toUpdateProgress("garbage")).toEqual({
      percent: 0,
      transferredBytes: 0,
      totalBytes: 0,
      bytesPerSecond: 0,
    });
  });
});
