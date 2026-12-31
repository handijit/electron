import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

vi.mock(
  "electron",
  async () => (await import("../helpers/core-electron")).fakeElectron
);

import endFailedStart from "../../lib/main/failed-start";
import QUIET_SWITCH from "../../lib/shared/quiet-switch.constants";
import { fakeElectron, paths, resetElectron } from "../helpers/core-electron";

const { app, dialog } = fakeElectron;

describe("endFailedStart", () => {
  let folder: string;
  let said: string[];
  beforeEach(() => {
    resetElectron();
    dialog.showErrorBox.mockClear();
    app.exit.mockClear();
    folder = mkdtempSync(join(tmpdir(), "failed-start-"));
    paths["logs"] = folder;
    said = [];
    vi.spyOn(process.stderr, "write").mockImplementation((text) => {
      said.push(String(text));
      return true;
    });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    rmSync(folder, { recursive: true, force: true });
  });

  test("should say in plain words that the program did not open, and keep the reason in the log", async () => {
    await endFailedStart("Oto Servis")(new TypeError("x is not a function"));
    const [title, text] = dialog.showErrorBox.mock.calls[0] ?? [];
    expect(title).toBe("Oto Servis açılamadı");
    expect(text).toBe(
      "Bilgisayarı yeniden başlatıp programı yeniden açın. Yine açılmazsa Han Dijit'e haber verin."
    );
    expect(said.join("")).toContain("TypeError: x is not a function");
    expect(readFileSync(join(folder, "main.log"), "utf8")).toContain(
      "x is not a function"
    );
    expect(app.exit).toHaveBeenCalledExactlyOnceWith(1);
  });

  test("should say that the disk is full when that is why, however deep it is told", async () => {
    const full = Object.assign(new Error("write"), { code: "ENOSPC" });
    await endFailedStart("Oto Servis")(new Error("open", { cause: full }));
    expect(dialog.showErrorBox).toHaveBeenCalledExactlyOnceWith(
      "Diskte yer kalmadı",
      expect.stringContaining("Oto Servis açılamadı")
    );
  });

  test("should open no box over the work of the person at the computer in a quiet start", async () => {
    app.commandLine.hasSwitch.mockImplementation(
      (name) => name === QUIET_SWITCH
    );
    await endFailedStart("Oto Servis")("koptu");
    expect(dialog.showErrorBox).not.toHaveBeenCalled();
    expect(said.join("")).toContain("koptu");
    expect(app.exit).toHaveBeenCalledExactlyOnceWith(1);
  });

  test("should end the program even where no log can be written", async () => {
    app.getPath.mockImplementation(() => {
      throw new Error("no path");
    });
    await endFailedStart("Oto Servis")(new Error("koptu"));
    expect(dialog.showErrorBox).toHaveBeenCalledOnce();
    expect(app.exit).toHaveBeenCalledExactlyOnceWith(1);
  });
});
