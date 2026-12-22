import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import type * as Fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

vi.mock(
  "electron",
  async () => (await import("../helpers/core-electron")).fakeElectron
);
const { write } = vi.hoisted(() => ({
  write: { code: null as string | null },
}));
vi.mock("node:fs", async (importOriginal) => {
  const actual = await importOriginal<typeof Fs>();
  return {
    ...actual,
    writeFileSync: (...args: Parameters<typeof actual.writeFileSync>) => {
      actual.writeFileSync(...args);
      if (write.code !== null)
        throw Object.assign(new Error(write.code), { code: write.code });
    },
  };
});

import { reportFullDisk } from "../../lib/main/disk-room";
import { fakeElectron, resetElectron } from "../helpers/core-electron";

describe("reportFullDisk", () => {
  let folder: string;
  beforeEach(() => {
    resetElectron();
    fakeElectron.dialog.showErrorBox.mockClear();
    folder = mkdtempSync(join(tmpdir(), "disk-room-"));
    fakeElectron.app.getPath.mockReturnValue(folder);
    write.code = null;
  });
  afterEach(() => {
    fakeElectron.app.getPath.mockReset();
    rmSync(folder, { recursive: true, force: true });
  });

  test("should say why the program does not open when the disk is full", () => {
    write.code = "ENOSPC";
    reportFullDisk();
    expect(fakeElectron.dialog.showErrorBox).toHaveBeenCalledExactlyOnceWith(
      "Diskte yer kalmadı",
      expect.stringContaining(
        "Notlarım açılamadı, çünkü bilgisayarın diskinde hiç yer yok."
      )
    );
    expect(readdirSync(folder)).toEqual([]);
  });

  test("should be silent when another instance is what runs", () => {
    reportFullDisk();
    write.code = "EACCES";
    reportFullDisk();
    expect(fakeElectron.dialog.showErrorBox).not.toHaveBeenCalled();
    expect(readdirSync(folder)).toEqual([]);
  });
});
