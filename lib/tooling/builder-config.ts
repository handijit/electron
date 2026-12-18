import { ELECTRON_FUSES } from "./fuses";
import { programScheme, programUrls } from "../shared/program-urls";
import { readProgram } from "./program";
import type { ProgramPackage } from "./program";

/** Options of `createBuilderConfig`. */
type BuilderConfigOptions = {
  /** The program's package.json. */
  readonly pkg: ProgramPackage;
  /** The environment (signing switches). */
  readonly env: Readonly<Record<string, string | undefined>>;
  /** The platform the build runs on (`process.platform`): picks the NSIS toolset. */
  readonly platform: string;
  /** Files beside `out/**`, `build/identity/tray/**` and package.json that ship in the asar. */
  readonly extraFiles?: readonly string[];
};

const requireEnv = (
  env: BuilderConfigOptions["env"],
  names: readonly string[],
  why: string
): void => {
  const missing = names.filter((name) => !env[name]);
  if (missing.length > 0)
    throw new Error(`${why}: ${missing.join(", ")} not set`);
};

/**
 * The electron-builder configuration of a Han Dijit program (ELECTRON_APP sections 11-12), all
 * from its package.json: `<slug>-<version>-<os>-<arch>.<ext>` artifacts, the fuses, the D35 logo
 * files `npm run identity` writes (`build/identity/<slug>.icns|.ico`), macOS dmg + zip for arm64
 * and x64, Windows x64 NSIS per user and unsigned (decision D34, `verifyUpdateCodeSignature:
 * false`), data kept on uninstall (D33), the generic feed on indir.handijit.com.
 *
 * `DESKTOP_MAC_SIGN=1` signs with Developer ID, hardened runtime and notarization (the notary
 * key from `APPLE_API_KEY`, `APPLE_API_KEY_ID`, `APPLE_API_ISSUER`); otherwise macOS is ad-hoc
 * signed (the fuses break Electron's own signature) and cannot update itself.
 */
const createBuilderConfig = ({
  pkg,
  env,
  platform,
  extraFiles = [],
}: BuilderConfigOptions): Record<string, unknown> => {
  const program = readProgram(pkg);
  const isMacSigned = env["DESKTOP_MAC_SIGN"] === "1";
  if (isMacSigned)
    requireEnv(
      env,
      ["APPLE_API_KEY", "APPLE_API_KEY_ID", "APPLE_API_ISSUER"],
      "A signed macOS build needs the notary API key"
    );
  const identity = `build/identity/${program.slug}`;
  return {
    appId: program.appId,
    productName: program.productName,
    copyright: "Copyright © Han Dijit",
    directories: { buildResources: "build", output: "dist" },
    files: ["out/**", "build/identity/tray/**", "package.json", ...extraFiles],
    asar: true,
    artifactName: `${program.slug}-\${version}-\${os}-\${arch}.\${ext}`,
    electronFuses: { ...ELECTRON_FUSES },
    // 1.12 (S3): the program's own scheme, so handijit.com's finished pages can bring it back.
    protocols: [
      { name: program.productName, schemes: [programScheme(program.slug)] },
    ],
    // The legacy NSIS toolset's makensis is x86_64-only; the unified bundle runs natively on an
    // Apple silicon Mac. On Windows the bundle's makensis.cmd wrapper breaks the version-info
    // arguments, so Windows keeps the legacy makensis.exe; the installer script is the same.
    toolsets: platform === "win32" ? {} : { nsis: "1.2.1" },
    mac: {
      target: [
        { target: "dmg", arch: ["arm64", "x64"] },
        // What the updater downloads (Squirrel.Mac); required next to the dmg.
        { target: "zip", arch: ["arm64", "x64"] },
      ],
      category: "public.app-category.business",
      icon: `${identity}.icns`,
      minimumSystemVersion: "13.0",
      extendInfo: { CFBundleDisplayName: program.productName },
      entitlements: "build/entitlements.mac.plist",
      entitlementsInherit: "build/entitlements.mac.plist",
      ...(isMacSigned
        ? { hardenedRuntime: true, notarize: true }
        : { identity: "-", hardenedRuntime: false, notarize: false }),
    },
    // The dmg is signed, notarized and stapled after the build (that changes its bytes), so it
    // stays out of the channel file: the updater uses the zip.
    dmg: { title: "${productName} ${version}", writeUpdateInfo: false },
    win: {
      target: [{ target: "nsis", arch: ["x64"] }],
      icon: `${identity}.ico`,
      // Unsigned by decision D34: written out, so that a certificate added by accident does not
      // make installed programs refuse every update.
      verifyUpdateCodeSignature: false,
      signAndEditExecutable: true,
    },
    nsis: {
      oneClick: true,
      // Per user: updates install without an administrator prompt.
      perMachine: false,
      shortcutName: program.productName,
      uninstallDisplayName: program.productName,
      // The data and its backups stay on this computer (D33).
      deleteAppDataOnUninstall: false,
    },
    publish: { provider: "generic", url: programUrls(program.slug).feedUrl },
  };
};

export type { BuilderConfigOptions };
export { createBuilderConfig };
