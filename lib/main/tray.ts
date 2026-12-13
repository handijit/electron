import { Menu, Tray } from "electron";
import type { MenuItemConstructorOptions, NativeImage } from "electron";

/** A tray menu item: the part of Electron's `MenuItemConstructorOptions` a program writes. */
type TrayMenuItem = {
  id?: string;
  label?: string;
  type?: "normal" | "separator" | "submenu";
  enabled?: boolean;
  toolTip?: string;
  click?: () => void;
  submenu?: TrayMenuItem[];
};

/** Options of `createTray`. */
type TrayOptions = {
  /** The icon: a file's path or an image (on macOS a template image, `…Template.png`). */
  icon: string | NativeImage;
  /** The text shown over the icon. */
  tooltip?: string;
  /** The program's items (`setItems` replaces them). */
  items?: readonly TrayMenuItem[];
  /**
   * Shows the program's window: a click on the icon (Windows, Linux) and the menu's first item
   * (macOS opens the menu on a click).
   */
  onOpen?: () => void;
  /** The open item's label. Default "Aç". */
  openLabel?: string;
  /** Quits the program: the menu's last item. None without it. */
  onQuit?: () => void;
  /** The quit item's label. Default "Çıkış". */
  quitLabel?: string;
};

/** The program's icon in the system tray, as `@handijitcom/app-kit`'s `bindSchedulerTray` uses it. */
type AppTray = {
  /** Replaces the program's items; the open and quit items stay around them. */
  setItems: (items: readonly TrayMenuItem[]) => void;
  setTooltip: (tooltip: string) => void;
  isDestroyed: () => boolean;
  /** Takes the icon away; a call after the first does nothing. */
  dispose: () => void;
};

const SEPARATOR: TrayMenuItem = { type: "separator" };

/**
 * The program's icon in the system tray (REFERANS rule 9: the program stays open there while its
 * window is closed): a menu of the program's items between "Aç" (`onOpen`) and "Çıkış"
 * (`onQuit`), a click on the icon showing the window, and a tooltip. A call on a disposed tray
 * does nothing. Create it once the app is ready.
 */
const createTray = ({
  icon,
  tooltip,
  items = [],
  onOpen,
  openLabel = "Aç",
  onQuit,
  quitLabel = "Çıkış",
}: TrayOptions): AppTray => {
  const tray = new Tray(icon);
  let current: readonly TrayMenuItem[] = items;

  const render = (): void => {
    const head: TrayMenuItem[] =
      onOpen === undefined
        ? []
        : [{ id: "tray:open", label: openLabel, click: onOpen }];
    const tail: TrayMenuItem[] =
      onQuit === undefined
        ? []
        : [{ id: "tray:quit", label: quitLabel, click: onQuit }];
    const template = [
      ...head,
      ...(head.length > 0 && current.length > 0 ? [SEPARATOR] : []),
      ...current,
      ...(tail.length > 0 && head.length + current.length > 0
        ? [SEPARATOR]
        : []),
      ...tail,
    ];
    tray.setContextMenu(
      Menu.buildFromTemplate(template as MenuItemConstructorOptions[])
    );
  };

  if (tooltip !== undefined) tray.setToolTip(tooltip);
  if (onOpen !== undefined) tray.on("click", () => onOpen());
  render();

  return {
    setItems: (next) => {
      if (tray.isDestroyed()) return;
      current = next;
      render();
    },
    setTooltip: (text) => {
      if (!tray.isDestroyed()) tray.setToolTip(text);
    },
    isDestroyed: () => tray.isDestroyed(),
    dispose: () => {
      if (!tray.isDestroyed()) tray.destroy();
    },
  };
};

export type { AppTray, TrayMenuItem, TrayOptions };
export { createTray };
