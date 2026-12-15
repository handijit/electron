import { describe, expect, test } from "vitest";

import { checkDeps } from "../../lib/tooling/cli/check-deps";
import { fakeSystem } from "../helpers/fake-system";

const NM = "/p/node_modules";

/** A program whose main side imports `imports`, over the given installed packages. */
const setup = (
  dependencies: Record<string, string>,
  imports: string,
  installed: Record<
    string,
    { files: Record<string, string>; dependencies?: Record<string, string> }
  >
) => {
  const files: Record<string, string> = {
    "/p/package.json": JSON.stringify({ dependencies }),
    "/p/out/main/index.js": imports,
    "/p/out/main/chunks/shared.js": 'import "@handijitcom/data";',
  };
  for (const [name, { files: own, dependencies: deps }] of Object.entries(
    installed
  )) {
    files[`${NM}/${name}/package.json`] = JSON.stringify({
      dependencies: deps ?? {},
    });
    for (const [file, text] of Object.entries(own))
      files[`${NM}/${name}/${file}`] = text;
  }
  const fake = fakeSystem({
    files,
    dirs: {
      "/p/out/main": ["index.js", "chunks", "index.js.map"],
      "/p/out/main/chunks": ["shared.js"],
    },
  });
  const resolve = (id: string, from?: string): string => {
    const path = id.startsWith("/") ? id : `${NM}/${id}`;
    const candidates = [path, `${path}.js`, `${path}/index.js`];
    const found = candidates.find((candidate) => fake.files.has(candidate));
    if (found === undefined)
      throw new Error(`Cannot find ${id} from ${String(from)}`);
    return found;
  };
  return { ...fake, system: { ...fake.system, resolve } };
};

describe("check-deps", () => {
  test("should name a house package's peer the program does not package", () => {
    const { system } = setup(
      { "@handijitcom/print": "^1", "@handijitcom/data": "^2" },
      'import { readDocumentCss } from "@handijitcom/print/node"; import fs from "node:fs"; import { app } from "electron"; import path from "path";',
      {
        "@handijitcom/print": {
          files: {
            "node.js": 'import "./index.js"; const x = "00:00";',
            "index.js":
              'import { encode } from "@handijitcom/barcode"; import "./missing.js";',
          },
        },
        "@handijitcom/barcode": { files: { "index.js": "" } },
        "@handijitcom/data": { files: { "index.js": "" } },
      }
    );
    expect(() => checkDeps(system)).toThrow(
      /add them to "dependencies":\n {2}@handijitcom\/barcode \(loaded by @handijitcom\/print\)$/u
    );
  });

  test("should pass when every loaded package is packaged, through a dependency too", () => {
    const { system, logs } = setup(
      {
        "@handijitcom/print": "^1",
        "@handijitcom/data": "^2",
        "left-pad": "^1",
        "not-installed-yet": "^1",
      },
      'import "@handijitcom/print"; const lazy = () => import("left-pad"); require("debug");',
      {
        "@handijitcom/print": {
          files: { "index.js": 'import "@handijitcom/barcode";' },
          dependencies: { "@handijitcom/barcode": "^1" },
        },
        "@handijitcom/barcode": { files: { "index.js": "" } },
        "@handijitcom/data": {
          files: { "index.js": "" },
          dependencies: { "@handijitcom/barcode": "^1" },
        },
        "left-pad": {
          files: { "index.js": 'require("supports-color")' },
          dependencies: { debug: "^4" },
        },
        debug: { files: { "index.js": "" } },
      }
    );
    checkDeps(system);
    expect(logs).toEqual([
      "check-deps: the 5 packages the main side loads are all packaged",
    ]);
  });

  test("should ask for the build first", () => {
    const { system } = fakeSystem({ files: { "/p/package.json": "{}" } });
    expect(() => checkDeps(system)).toThrow(/run the build first/);
  });

  test("should skip what no build could load and read each file once", () => {
    const { system, logs } = setup(
      { "@handijitcom/print": "^1", "@handijitcom/data": "^2" },
      'import "not-installed"; import "@handijitcom/print"; import "@handijitcom/print/again"; import "@handijitcom/print";',
      {
        "@handijitcom/print": {
          files: {
            "index.js": 'import "./index.js";',
            "again.js": 'import "./index.js";',
          },
        },
        "@handijitcom/data": { files: { "index.js": "" } },
      }
    );
    checkDeps(system);
    expect(logs).toEqual([
      "check-deps: the 2 packages the main side loads are all packaged",
    ]);
  });
});
