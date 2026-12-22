import { describe, expect, test } from "vitest";

import { readProgram } from "../../lib/tooling/program";
import { programUrls, updatePolicyUrl } from "../../lib/shared/program-urls";
import { PACKAGE } from "../helpers/fake-system";

describe("readProgram", () => {
  test("should read the identity and the smoke settings from package.json", () => {
    expect(readProgram(PACKAGE)).toEqual({
      slug: "ornek-program",
      productName: "Han Dijit Ornek",
      displayName: "Han Dijit Ornek",
      version: "1.0.0",
      appId: "com.handijit.ornek-program",
      smoke: { expect: ["Bugün"], dismiss: ["Şimdilik geç"], activation: [] },
    });
  });

  test("should read the name people see, with its Turkish letters", () => {
    const handijitProgram = { displayName: "Han Dijit Örnek" };
    expect(readProgram({ ...PACKAGE, handijitProgram })).toMatchObject({
      productName: "Han Dijit Ornek",
      displayName: "Han Dijit Örnek",
    });
  });

  test("should default the smoke settings to none", () => {
    const bare = { ...PACKAGE, handijitProgram: undefined };
    expect(readProgram(bare).smoke).toEqual({
      expect: [],
      dismiss: [],
      activation: [],
    });
    expect(
      readProgram({ ...bare, handijitProgram: { smoke: null } }).smoke
    ).toEqual({
      expect: [],
      dismiss: [],
      activation: [],
    });
    expect(
      readProgram({ ...bare, handijitProgram: null }).smoke.expect
    ).toEqual([]);
  });

  test.each([
    [{ name: "Ornek" }, /slug/],
    [{ name: undefined }, /slug/],
    [{ productName: "Han Dijit Örnek" }, /ASCII/],
    [{ productName: 3 }, /ASCII/],
    [{ version: "" }, /version/],
    [{ version: 1 }, /version/],
    [{ handijitProgram: { displayName: "Giriş/Çıkış" } }, /displayName/],
    [{ handijitProgram: { displayName: 3 } }, /displayName/],
    [{ handijitProgram: { smoke: { expect: "Bugün" } } }, /expect/],
    [{ handijitProgram: { smoke: { dismiss: [""] } } }, /dismiss/],
  ])("should refuse %j", (patch, message) => {
    expect(() => readProgram({ ...PACKAGE, ...patch })).toThrow(message);
  });
});

describe("program addresses", () => {
  test("should derive every address from the slug", () => {
    expect(programUrls("oto-servis")).toEqual({
      feedUrl: "https://indir.handijit.com/oto-servis/",
      remoteDir: "/opt/downloads/oto-servis",
      releaseApi:
        "https://api.handijit.com/api/release/products/oto-servis/releases",
    });
  });

  test("should read the policy over https only", () => {
    expect(updatePolicyUrl("https://api.handijit.com/api", "x")).toBe(
      "https://api.handijit.com/api/public/products/x/update-policy"
    );
    expect(updatePolicyUrl("http://localhost:8080/api", "x")).toBeNull();
  });
});
