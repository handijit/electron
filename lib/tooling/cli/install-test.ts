import { join, win32 } from "node:path";

import { readProgram } from "../program";
import { fail, runOrFail } from "./system";
import type { System } from "./system";

type UninstallEntry = { readonly version: string; readonly folder: string };

const versionOf = (installer: string): string =>
  /-(\d+\.\d+\.\d+(?:-[\w.]+)?)-win-/.exec(installer)?.[1] ??
  fail(`no version in ${installer}`);

/** The program's uninstall entry for this user: its version and folder. */
const installed = (
  system: System,
  displayName: string
): UninstallEntry | null => {
  const script =
    "Get-ItemProperty 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*' -ErrorAction SilentlyContinue |" +
    ` Where-Object { $_.DisplayName -eq '${displayName.replaceAll("'", "''")}' } |` +
    " Select-Object DisplayVersion, InstallLocation, UninstallString | ConvertTo-Json -Compress";
  // A runner with no uninstall entry yet has no such key: that is "not installed", not a failure.
  const text = system
    .run("powershell", ["-NoProfile", "-Command", script], { quiet: true })
    .stdout.trim();
  if (text === "") return null;
  const entry = JSON.parse(text) as unknown;
  if (Array.isArray(entry)) fail(`more than one uninstall entry: ${text}`);
  const { DisplayVersion, InstallLocation, UninstallString } = entry as {
    DisplayVersion: string;
    InstallLocation: string | null;
    UninstallString: string | null;
  };
  // electron-builder's per-user installer leaves InstallLocation empty; the uninstaller sits in
  // the program's folder: "C:\...\Uninstall <name>.exe" /currentuser
  const uninstaller = /^"([^"]+)"/.exec(UninstallString ?? "")?.[1];
  const folder =
    InstallLocation ||
    (uninstaller === undefined ? null : win32.dirname(uninstaller));
  if (folder === null)
    fail(`no install folder in the uninstall entry: ${text}`);
  return { version: DisplayVersion, folder: folder as string };
};

/**
 * The Windows install and update test on a CI runner (ELECTRON_APP section 16): the unsigned
 * NSIS installer installs silently for this user, the installed program passes the smoke test,
 * a higher version installs over it the way electron-updater runs it (`/S --updated`), and the
 * updated program passes the smoke test again. Both installers come from a local-target build.
 */
const installTest = async (
  system: System,
  installers: readonly string[],
  smoke: (exe: string) => Promise<void>
): Promise<void> => {
  const [first, second] = installers;
  if (system.platform !== "win32") fail("install-test runs on Windows only");
  if (first === undefined || second === undefined)
    fail("usage: handijit-desktop install-test <installer A> <installer B>");
  const { displayName, productName } = readProgram(
    JSON.parse(system.readText(join(system.cwd, "package.json"))) as never
  );
  const install = (installer: string, args: readonly string[]): string => {
    const started = system.now();
    runOrFail(system, win32.resolve(installer), args, { timeoutMs: 300_000 });
    const entry = installed(system, displayName);
    const version = versionOf(installer);
    if (entry?.version !== version)
      fail(
        `after ${installer}: installed version ${entry?.version ?? "none"}, expected ${version}`
      );
    const exe = win32.join(
      (entry as UninstallEntry).folder,
      `${productName}.exe`
    );
    if (!system.exists(exe)) fail(`${exe} is missing`);
    system.log(
      `install-test: ${version} installed in ${Math.round((system.now() - started) / 1000)} s: ${exe}`
    );
    return exe;
  };
  if (installed(system, displayName) !== null)
    fail("the program is already installed on this runner");
  await smoke(install(first as string, ["/S"]));
  await smoke(install(second as string, ["/S", "--updated"]));
  system.log(
    `install-test: ${versionOf(first as string)} installed, updated to ${versionOf(second as string)}, both started`
  );
};

export { installTest };
