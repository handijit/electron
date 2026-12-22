import { describe, expect, test } from "vitest";

import {
  nextVersion,
  releaseAll,
  withEntry,
} from "../../lib/tooling/cli/release-all";
import { runCli } from "../../lib/tooling/cli/run-cli";
import type { RunCall } from "../helpers/fake-system";
import { fakeSystem } from "../helpers/fake-system";

const ENGINE = "@handijitcom/engine-service-and-work-order@12.1.0";

/** Two programs' repositories, on master and clean unless a run says otherwise. */
const setup = (run?: (call: RunCall) => object | undefined) =>
  fakeSystem({
    files: {
      "/p/teknik-servis/package.json": JSON.stringify({
        name: "teknik-servis",
        version: "1.0.0",
      }),
      "/p/teknik-servis/CHANGELOG.md":
        "# Değişiklikler\n\n## 1.0.0 (2026-12-19)\n\n- İlk sürüm.\n",
      "/p/oto-servis/package.json": JSON.stringify({
        name: "oto-servis",
        version: "1.4.2",
      }),
      "/p/oto-servis/CHANGELOG.md": "# Değişiklikler\n",
    },
    run: (call) => {
      if (call.command === "git" && call.args.includes("--abbrev-ref"))
        return { stdout: "master\n" };
      return run?.(call);
    },
  });

/** A run's line as the owner would type it. */
const line = (call: RunCall): string =>
  call.command === "sh"
    ? (call.args[1] as string)
        .replace(/^cd "[^"]*" && /u, "")
        .replace(/"/gu, "")
    : [call.command, ...call.args.filter((arg) => !arg.startsWith("/p/"))]
        .join(" ")
        .replace("-C ", "");

describe("release-all: every program of an engine in one command", () => {
  test("raises a version: a patch, or a minor with the patch at 0", () => {
    expect(nextVersion("1.4.2", false)).toBe("1.4.3");
    expect(nextVersion("1.4.2", true)).toBe("1.5.0");
    expect(() => nextVersion("1.4", false)).toThrow("not a release version");
  });

  test("dates the notes first under the title, or at the end of a CHANGELOG with none", () => {
    expect(
      withEntry(
        "# Değişiklikler\n\n## 1.0.0 (2026-12-19)\n\n- A\n",
        "1.0.1",
        "2026-12-20",
        ["B", "C"]
      )
    ).toBe(
      "# Değişiklikler\n\n## 1.0.1 (2026-12-20)\n\n- B\n- C\n\n## 1.0.0 (2026-12-19)\n\n- A\n"
    );
    expect(withEntry("# Değişiklikler\n", "1.0.0", "2026-12-20", ["İlk"])).toBe(
      "# Değişiklikler\n\n## 1.0.0 (2026-12-20)\n\n- İlk\n\n"
    );
  });

  test("binds the engine, raises and dates, commits, verifies, pushes and releases each", () => {
    const fake = setup();
    releaseAll(fake.system, {
      engine: ENGINE,
      programs: ["teknik-servis", "oto-servis"],
      notes: ["Gün planı ve saha dönüşü eklendi."],
      minor: true,
      dryRun: false,
      today: "2026-12-20",
    });
    expect(
      JSON.parse(fake.files.get("/p/teknik-servis/package.json") as string)
    ).toMatchObject({ version: "1.1.0" });
    expect(fake.files.get("/p/teknik-servis/CHANGELOG.md")).toContain(
      "## 1.1.0 (2026-12-20)\n\n- Gün planı ve saha dönüşü eklendi.\n\n## 1.0.0"
    );
    expect(
      JSON.parse(fake.files.get("/p/oto-servis/package.json") as string)
    ).toMatchObject({ version: "1.5.0" });
    const teknik = fake.runs
      .filter((call) => JSON.stringify(call.args).includes("teknik-servis"))
      .map(line);
    expect(teknik).toEqual([
      "git rev-parse --abbrev-ref HEAD",
      "git status --porcelain",
      "git pull --rebase --quiet",
      "git log --format=%s origin/master..HEAD",
      `npm install ${ENGINE} --save-exact --no-audit --no-fund`,
      "git add package.json package-lock.json CHANGELOG.md",
      `git commit --quiet -m release: 1.1.0 on ${ENGINE}`,
      "npx handijit-desktop verify",
      "git push --quiet origin master",
      "npx handijit-desktop release --dry-run",
      "npx handijit-desktop release",
    ]);
    // The push keeps the SSH connection alive through the pre-push hook.
    expect(
      fake.runs.find((call) => call.args.includes("push"))?.options?.env
    ).toEqual({
      GIT_SSH_COMMAND:
        "ssh -o ServerAliveInterval=30 -o ServerAliveCountMax=20",
    });
    expect(fake.logs.at(-1)).toBe(
      "\nDrafts waiting in the panel (Programlar → the program → Yayınla): teknik-servis 1.1.0, oto-servis 1.5.0" +
        "\nThen in each program: handijit-desktop publish-channel (no installed program sees it before)"
    );
  });

  test("a dry run releases nothing and puts each tree back", () => {
    const fake = setup();
    releaseAll(fake.system, {
      engine: ENGINE,
      programs: ["teknik-servis"],
      notes: ["Düzeltmeler."],
      minor: false,
      dryRun: true,
    });
    expect(fake.runs.map(line).slice(4)).toEqual([
      `npm install ${ENGINE} --save-exact --no-audit --no-fund`,
      "npx handijit-desktop release --dry-run",
      "git checkout -- package.json package-lock.json CHANGELOG.md",
      "npm ci --no-audit --no-fund",
    ]);
    expect(fake.logs.at(-1)).toBe(
      "\nDry run done: nothing was committed, pushed or uploaded."
    );
  });

  test("stops at a program off master, with changes, or at a step that fails", () => {
    const off = fakeSystem({
      run: (call) =>
        call.args.includes("--abbrev-ref")
          ? { stdout: "feature\n" }
          : undefined,
    });
    const base = {
      engine: ENGINE,
      programs: ["teknik-servis"],
      notes: ["N"],
      minor: false,
      dryRun: false,
    };
    expect(() => releaseAll(off.system, base)).toThrow("is not on master");
    const dirty = setup((call) =>
      call.args.includes("--porcelain")
        ? { stdout: " M src/a.ts\n" }
        : undefined
    );
    expect(() => releaseAll(dirty.system, base)).toThrow("uncommitted changes");
    // A run that stopped after the release commit: finished in the program, not raised again.
    const stopped = setup((call) =>
      call.args.includes("--format=%s")
        ? {
            stdout:
              "test: read the intake as optional\nrelease: 1.0.1 on @handijitcom/engine@13.4.1\n",
          }
        : undefined
    );
    expect(() => releaseAll(stopped.system, base)).toThrow(
      "teknik-servis has an unpushed release commit (release: 1.0.1 on @handijitcom/engine@13.4.1): finish it there"
    );
    expect(stopped.runs.some((call) => call.args.includes("install"))).toBe(
      false
    );
    // Unpushed work of another kind goes out with the release.
    const ahead = setup((call) =>
      call.args.includes("--format=%s")
        ? { stdout: "chore: doc-template ^1.4.0\n" }
        : undefined
    );
    releaseAll(ahead.system, base);
    expect(ahead.runs.some((call) => call.args.includes("push"))).toBe(true);
    const refused = setup((call) =>
      call.command === "sh" && (call.args[1] as string).includes("verify")
        ? { status: 1, stderr: "lint failed" }
        : undefined
    );
    expect(() => releaseAll(refused.system, base)).toThrow();
    expect(refused.runs.some((call) => call.args.includes("push"))).toBe(false);
  });

  test("asks for an engine with its version, the programs and the notes", () => {
    const { system } = setup();
    const base = {
      engine: ENGINE,
      programs: ["teknik-servis"],
      notes: ["N"],
      minor: false,
      dryRun: true,
    };
    expect(() => releaseAll(system, { ...base, engine: "engine" })).toThrow(
      "--engine takes a package and its version"
    );
    expect(() =>
      releaseAll(system, { ...base, engine: "@handijitcom/engine@latest" })
    ).toThrow("--engine takes a package and its version");
    expect(() => releaseAll(system, { ...base, programs: [] })).toThrow(
      "--programs"
    );
    expect(() => releaseAll(system, { ...base, notes: [] })).toThrow("--note");
  });

  test("runs from the command line with its flags", async () => {
    const fake = setup();
    expect(
      await runCli(fake.system, [
        "release-all",
        "--engine",
        ENGINE,
        "--programs",
        "teknik-servis, oto-servis",
        "--note",
        "Bir",
        "--note",
        "İki",
        "--minor",
        "--dry-run",
      ])
    ).toBe(0);
    expect(fake.files.get("/p/oto-servis/CHANGELOG.md")).toMatch(
      /## 1\.5\.0 \(\d{4}-\d{2}-\d{2}\)\n\n- Bir\n- İki\n/u
    );
    expect(await runCli(fake.system, ["release-all", "--note"])).toBe(1);
  });
});
