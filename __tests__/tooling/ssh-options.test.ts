import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, test } from "vitest";

import { SSH_OPTIONS } from "../../lib/tooling/cli/host";

const FOLDER = join(import.meta.dirname, "../../lib/tooling");

describe("SSH_OPTIONS", () => {
  test("should fail a dead connection in about a minute, never asking", () => {
    expect(SSH_OPTIONS.join(" ")).toBe(
      "-o BatchMode=yes -o ConnectTimeout=20 -o ServerAliveInterval=15 -o ServerAliveCountMax=4"
    );
  });

  test("should be given to every ssh and scp the tool starts", () => {
    const calls = readdirSync(FOLDER, { recursive: true, encoding: "utf8" })
      .filter((name) => name.endsWith(".ts"))
      .flatMap((name) =>
        [
          ...readFileSync(join(FOLDER, name), "utf8").matchAll(
            /["'`](?:ssh|scp|sftp|rsync)["'`],\s*(\[\s*\.{3}SSH_OPTIONS,)?/gu
          ),
        ].map((match) => ({ name, given: match[1] }))
      );
    expect(calls.map((call) => call.name).sort()).toEqual([
      "cli/channel.ts",
      "cli/release.ts",
      "cli/release.ts",
    ]);
    expect(calls.filter((call) => call.given === undefined)).toEqual([]);
  });
});
