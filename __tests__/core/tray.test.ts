import { beforeEach, describe, expect, test, vi } from "vitest";

vi.mock(
  "electron",
  async () => (await import("../helpers/core-electron")).fakeElectron
);

import { createTray } from "../../lib/main/tray";
import type { TrayMenuItem } from "../../lib/main/tray";
import { FakeTray, resetElectron } from "../helpers/core-electron";

beforeEach(() => {
  resetElectron();
});

/** The menu the tray shows now: the template its last `setContextMenu` was built from. */
const menuOf = (tray: FakeTray): TrayMenuItem[] =>
  (tray.setContextMenu.mock.lastCall?.[0] as { template: TrayMenuItem[] })
    .template;

const only = (): FakeTray => FakeTray.instances[0] as FakeTray;

describe("createTray", () => {
  test("should show the icon with the program's items between open and quit", () => {
    const onOpen = vi.fn();
    const onQuit = vi.fn();
    const run = vi.fn();
    const tray = createTray({
      icon: "/app/trayTemplate.png",
      tooltip: "Han Dijit Oto Servis",
      items: [{ id: "job", label: "Gece yedeği", click: run }],
      onOpen,
      onQuit,
    });
    const fake = only();
    expect(fake.icon).toBe("/app/trayTemplate.png");
    expect(fake.setToolTip).toHaveBeenCalledWith("Han Dijit Oto Servis");
    const menu = menuOf(fake);
    expect(menu.map((item) => item.label ?? item.type)).toEqual([
      "Aç",
      "separator",
      "Gece yedeği",
      "separator",
      "Çıkış",
    ]);
    menu[0]?.click?.();
    menu[2]?.click?.();
    menu[4]?.click?.();
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledTimes(1);
    expect(onQuit).toHaveBeenCalledTimes(1);
    fake.emit("click");
    expect(onOpen).toHaveBeenCalledTimes(2);
    expect(tray.isDestroyed()).toBe(false);
  });

  test("should replace the items and the tooltip, as bindSchedulerTray does", () => {
    const tray = createTray({
      icon: "/app/tray.png",
      onOpen: vi.fn(),
      openLabel: "Pencereyi aç",
    });
    const fake = only();
    expect(fake.setToolTip).not.toHaveBeenCalled();
    expect(menuOf(fake).map((item) => item.label)).toEqual(["Pencereyi aç"]);
    tray.setItems([
      { id: "scheduler:heading", label: "Arka plan işleri", enabled: false },
      {
        id: "scheduler:a",
        label: "Yedek",
        type: "submenu",
        submenu: [{ label: "Şimdi çalıştır" }],
      },
    ]);
    expect(menuOf(fake).map((item) => item.label ?? item.type)).toEqual([
      "Pencereyi aç",
      "separator",
      "Arka plan işleri",
      "Yedek",
    ]);
    tray.setTooltip("2 iş çalışıyor");
    expect(fake.setToolTip).toHaveBeenLastCalledWith("2 iş çalışıyor");
  });

  test("should show only the program's items and quit without an open item", () => {
    const tray = createTray({
      icon: "/app/tray.png",
      onQuit: vi.fn(),
      quitLabel: "Kapat",
    });
    const fake = only();
    expect(menuOf(fake).map((item) => item.label)).toEqual(["Kapat"]);
    tray.setItems([{ label: "Bir" }]);
    expect(menuOf(fake).map((item) => item.label ?? item.type)).toEqual([
      "Bir",
      "separator",
      "Kapat",
    ]);
    fake.emit("click");
    const bare = createTray({ icon: "/app/tray.png" });
    expect(menuOf(FakeTray.instances[1] as FakeTray)).toEqual([]);
    bare.dispose();
  });

  test("should take the icon away once, and do nothing after", () => {
    const tray = createTray({ icon: "/app/tray.png", items: [{ label: "A" }] });
    const fake = only();
    tray.dispose();
    tray.dispose();
    expect(fake.destroy).toHaveBeenCalledTimes(1);
    expect(tray.isDestroyed()).toBe(true);
    const menus = fake.setContextMenu.mock.calls.length;
    tray.setItems([{ label: "B" }]);
    tray.setTooltip("x");
    expect(fake.setContextMenu).toHaveBeenCalledTimes(menus);
    expect(fake.setToolTip).not.toHaveBeenCalled();
  });
});
