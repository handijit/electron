import { describe, expect, test } from "vitest";

import { createBuilderConfig } from "../../lib/tooling/builder-config";
import { PACKAGE } from "../helpers/fake-system";

describe("createBuilderConfig", () => {
  test("should name everything after the program and keep Windows unsigned", () => {
    const config = createBuilderConfig({
      pkg: PACKAGE,
      env: {},
      platform: "darwin",
    });
    expect(config).toMatchObject({
      appId: "com.handijit.ornek-program",
      productName: "Han Dijit Ornek",
      artifactName: "ornek-program-${version}-${os}-${arch}.${ext}",
      files: ["out/**", "build/identity/tray/**", "package.json"],
      toolsets: { nsis: "1.2.1" },
      mac: {
        icon: "build/identity/ornek-program.icns",
        identity: "-",
        notarize: false,
      },
      win: {
        icon: "build/identity/ornek-program.ico",
        verifyUpdateCodeSignature: false,
      },
      nsis: { perMachine: false, deleteAppDataOnUninstall: false },
      // 1.12 (S3): the program's own scheme for handijit.com's way back.
      protocols: [
        { name: "Han Dijit Ornek", schemes: ["handijit-ornek-program"] },
      ],
      publish: {
        provider: "generic",
        url: "https://indir.handijit.com/ornek-program/",
      },
    });
  });

  test("should keep the legacy NSIS toolset on Windows and ship extra files", () => {
    const config = createBuilderConfig({
      pkg: PACKAGE,
      env: {},
      platform: "win32",
      extraFiles: ["resources/**"],
    });
    expect(config["toolsets"]).toEqual({});
    expect(config["files"]).toContain("resources/**");
  });

  test("should sign and notarize macOS with the notary key", () => {
    const env = {
      DESKTOP_MAC_SIGN: "1",
      APPLE_API_KEY: "/k.p8",
      APPLE_API_KEY_ID: "id",
      APPLE_API_ISSUER: "is",
    };
    expect(
      createBuilderConfig({ pkg: PACKAGE, env, platform: "darwin" })["mac"]
    ).toMatchObject({
      hardenedRuntime: true,
      notarize: true,
    });
    expect(() =>
      createBuilderConfig({
        pkg: PACKAGE,
        env: { DESKTOP_MAC_SIGN: "1" },
        platform: "darwin",
      })
    ).toThrow(/APPLE_API_KEY, APPLE_API_KEY_ID, APPLE_API_ISSUER not set/);
  });
});
