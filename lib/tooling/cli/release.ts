import { join } from "node:path";

import { checkFuses } from "./check-fuses";
import { programUrls } from "../../shared/program-urls";
import { readProgram } from "../program";
import {
  checkVersion,
  crossCheckChannelFiles,
  parseChannelFile,
  planUpload,
  releaseFiles,
  releaseRecords,
} from "../release-plan";
import type { Checksums } from "../release-plan";
import { BUILD_TARGET_VARIABLE } from "../target";
import { FinalError, measureOnHost, persist } from "./host";
import { fail, runOrFail } from "./system";
import type { System } from "./system";
import { verifiedState, verifyOnce } from "./verify-stamp";

/** What a finished build leaves beside its files, for a release cut while it uploads. */
type Built = {
  readonly version: string;
  /** The verified content it was built from (`verifiedState`). */
  readonly key: string;
  readonly checksums: Checksums;
};

const readBuilt = (system: System, path: string): Built | undefined => {
  try {
    return JSON.parse(system.readText(path)) as Built;
  } catch {
    return undefined;
  }
};

/**
 * The local release of a program on the owner's Mac (ELECTRON_APP sections 11, 12, 18;
 * AGENT_GUIDE section 5; handijit-api docs/yayin.md):
 *
 *   1. version check (package.json against CHANGELOG.md), clean git tree, production target;
 *      the program's own `npm run verify` (lint, architecture, types, unit tests, QA gates), once
 *      per content: a clean tree whose key (HEAD's tree, dependencies, Node, Electron) already
 *      passed it at pre-push (`handijit-desktop verify`, a stamp in this computer's cache) is not
 *      verified again; `forceVerify` (--verify) runs it anyway. Everything after it measures the
 *      package and always runs (AGENT_GUIDE section 4)
 *   2. build: electron-vite, every package the built main side loads is packaged (`check-deps`),
 *      then one electron-builder run for macOS arm64 + x64 (Developer ID signature and
 *      notarization with DESKTOP_MAC_SIGN=1, ad-hoc otherwise) and Windows x64 NSIS (unsigned,
 *      AGENT_GUIDE section 5)
 *   3. macOS: sign, notarize and staple the dmgs; codesign, spctl, stapler; fuses read back; the
 *      packaged program of this Mac's architecture started and its first screen read (`smoke`)
 *   4. checksums (base64 SHA-512, size) cross-checked with the channel files
 *   5. upload to /opt/downloads/<slug>/ over ssh: artifacts to temporary names, renamed, checked
 *      from outside; the channel files wait in `.channel/<version>/`; a published file is never
 *      overwritten
 *      The upload waits a dropped connection out, and a release cut there goes on where it was
 *      (2.8): run again on the same content it takes the signed files of `dist` as they are, and
 *      leaves what the host already holds byte for byte
 *   6. one DRAFT release record per platform at Han Dijit (X-Release-Token); publishing stays a
 *      panel action (the panel refreshes the program page's cache, the API does not), and
 *      `handijit-desktop publish-channel` then lets the installed programs see the version
 *
 * Secrets come from the environment and the login keychain only; nothing is written or printed:
 * DESKTOP_MAC_SIGN=1, APPLE_API_KEY (the .p8's path), APPLE_API_KEY_ID, APPLE_API_ISSUER,
 * CSC_NAME (optional), RELEASE_API_TOKEN, RELEASE_SSH_HOST (optional, default `contabo`).
 * `dryRun` does everything but the upload and the records.
 */
const release = async (
  system: System,
  {
    dryRun,
    forceVerify = false,
  }: { readonly dryRun: boolean; readonly forceVerify?: boolean }
): Promise<void> => {
  const { env, cwd } = system;
  const dist = join(cwd, "dist");
  const step = (title: string): void => system.log(`\n> ${title}`);
  const note = (text: string): void => system.log(`  ${text}`);
  const isMacSigned = env["DESKTOP_MAC_SIGN"] === "1";
  const sshHost = env["RELEASE_SSH_HOST"]?.trim() || "contabo";
  const ssh = (command: string, quiet = false) =>
    runOrFail(system, "ssh", ["-o", "BatchMode=yes", sshHost, command], {
      quiet,
    });

  // --- 1. Preconditions ---
  step("Version and CHANGELOG");
  if (system.platform !== "darwin")
    fail(
      "The release runs on the owner's Mac (macOS signing and notarization)."
    );
  const program = readProgram(
    JSON.parse(system.readText(join(cwd, "package.json"))) as never
  );
  const { slug, version, productName } = program;
  const scripts =
    (
      JSON.parse(system.readText(join(cwd, "package.json"))) as {
        scripts?: Record<string, string>;
      }
    ).scripts ?? {};
  const urls = programUrls(slug);
  const check = checkVersion({
    version,
    changelog: system.readText(join(cwd, "CHANGELOG.md")),
    requireDate: !dryRun,
  });
  if (!check.ok) fail(check.errors.join("\n  "));
  const { channel, notes } = check as Extract<typeof check, { ok: true }>;
  note(`${slug} ${version} (${channel} channel)`);

  const dirty = runOrFail(system, "git", ["status", "--porcelain"], {
    quiet: true,
  }).stdout.trim();
  if (dirty !== "") {
    if (dryRun) note("! the git tree is not clean (allowed in a dry run)");
    else fail("The git tree is not clean: release from a committed state.");
  }
  // Always the production target, a dry run included: the dry run checks the build that ships.
  const targetEnv = { [BUILD_TARGET_VARIABLE]: "production" };

  step("Signing");
  if (!isMacSigned && !dryRun)
    fail(
      "macOS is never released unsigned: set DESKTOP_MAC_SIGN=1 and the notary key variables."
    );
  let identity = "";
  if (isMacSigned) {
    const missing = [
      "APPLE_API_KEY",
      "APPLE_API_KEY_ID",
      "APPLE_API_ISSUER",
    ].filter((name) => !env[name]?.trim());
    if (missing.length > 0) fail(`not set: ${missing.join(", ")}`);
    if (!system.exists(env["APPLE_API_KEY"] as string))
      fail(
        "APPLE_API_KEY must be the path of the App Store Connect API key file."
      );
    const found =
      env["CSC_NAME"]?.trim() ||
      (/"(Developer ID Application: [^"]+)"/.exec(
        runOrFail(
          system,
          "security",
          ["find-identity", "-v", "-p", "codesigning"],
          {
            quiet: true,
          }
        ).stdout
      )?.[1] ??
        fail(
          "No Developer ID Application identity in the keychain (or set CSC_NAME)."
        ));
    // electron-builder takes the identity without the prefix; codesign matches the same rest.
    identity = found.replace(/^Developer ID Application:\s*/, "");
    note("Developer ID identity and notary API key found (values not shown)");
    note(
      "! the first codesign of a session asks for the login keychain password"
    );
  } else
    note(
      "dry run without DESKTOP_MAC_SIGN=1: macOS ad-hoc signed, not notarized"
    );
  note("Windows: unsigned (AGENT_GUIDE section 5, ELECTRON_APP section 12)");

  step(
    "Verify (npm run verify: lint, architecture, types, unit tests, QA gates)"
  );
  if (scripts["verify"] === undefined)
    fail(
      "package.json has no `verify` script: the release verifies the program first."
    );
  verifyOnce(system, { reuse: !forceVerify });

  const { artifacts, channelFiles } = releaseFiles(slug, version, channel);
  const measured = async (): Promise<Record<string, Checksums[string]>> => {
    const all: Record<string, Checksums[string]> = {};
    for (const file of artifacts) {
      const path = join(dist, file);
      all[file] = {
        sha512: await system.sha512(path),
        size: system.size(path),
      };
    }
    return all;
  };
  const builtPath = join(dist, "release-built.json");
  const contentKey = verifiedState(system)?.key;
  /** The signed files of a release cut while uploading, when nothing changed since. */
  const isBuiltBefore = async (): Promise<boolean> => {
    const built = readBuilt(system, builtPath);
    if (
      dryRun ||
      forceVerify ||
      contentKey === undefined ||
      built?.version !== version ||
      built.key !== contentKey ||
      [...artifacts, ...channelFiles].some(
        (file) => !system.exists(join(dist, file))
      )
    )
      return false;
    const now = await measured();
    return artifacts.every(
      (file) =>
        now[file]?.sha512 === built.checksums[file]?.sha512 &&
        now[file]?.size === built.checksums[file]?.size
    );
  };

  if (await isBuiltBefore()) {
    step(
      "Build: the signed files of the release that was cut are taken as they are"
    );
  } else {
    // --- 2. Build ---
    step("Build (electron-vite, production target)");
    runOrFail(system, "npx", ["electron-vite", "build"], { env: targetEnv });
    step("Dependencies of the built main side");
    runOrFail(system, "npx", ["handijit-desktop", "check-deps"]);
    step("Package: macOS arm64 + x64, Windows x64 (NSIS)");
    system.remove(dist);
    runOrFail(
      system,
      "npx",
      [
        "electron-builder",
        "--config",
        "electron-builder.config.mjs",
        "--mac",
        "--win",
        "--publish",
        "never",
      ],
      {
        env: {
          ...targetEnv,
          ...(isMacSigned ? { CSC_NAME: identity } : {}),
          CSC_IDENTITY_AUTO_DISCOVERY: isMacSigned ? "true" : "false",
        },
      }
    );
    const missing = [...artifacts, ...channelFiles].filter(
      (file) => !system.exists(join(dist, file))
    );
    if (missing.length > 0)
      fail(`electron-builder did not produce: ${missing.join(", ")}`);

    // --- 3. macOS dmgs, signatures, fuses; Windows update settings ---
    const appBundles = system
      .list(dist)
      .filter((entry) => entry.startsWith("mac"))
      .map((entry) => join(dist, entry, `${productName}.app`))
      .filter((path) => system.exists(path));
    if (appBundles.length !== 2)
      fail(`expected two macOS apps (arm64, x64), found ${appBundles.length}`);
    const dmgs = artifacts
      .filter((file) => file.endsWith(".dmg"))
      .map((file) => join(dist, file));
    if (isMacSigned) {
      step("macOS: sign, notarize and staple the dmgs");
      for (const dmg of dmgs) {
        runOrFail(system, "codesign", ["--sign", identity, "--timestamp", dmg]);
        runOrFail(system, "xcrun", [
          "notarytool",
          "submit",
          dmg,
          "--key",
          env["APPLE_API_KEY"] as string,
          "--key-id",
          env["APPLE_API_KEY_ID"] as string,
          "--issuer",
          env["APPLE_API_ISSUER"] as string,
          "--wait",
        ]);
        runOrFail(system, "xcrun", ["stapler", "staple", dmg]);
      }
    }
    step("macOS: verify signatures");
    for (const app of appBundles) {
      runOrFail(
        system,
        "codesign",
        ["--verify", "--deep", "--strict", "--verbose=2", app],
        {
          quiet: true,
        }
      );
      if (isMacSigned) {
        runOrFail(system, "spctl", [
          "--assess",
          "--type",
          "execute",
          "--verbose",
          app,
        ]);
        runOrFail(system, "xcrun", ["stapler", "validate", app]);
      }
      note(
        `${app.slice(dist.length + 1)}: ${isMacSigned ? "signed, notarized, stapled" : "ad-hoc signature valid"}`
      );
    }
    if (isMacSigned)
      for (const dmg of dmgs) {
        runOrFail(system, "spctl", [
          "--assess",
          "--type",
          "open",
          "--context",
          "context:primary-signature",
          "--verbose",
          dmg,
        ]);
        runOrFail(system, "xcrun", ["stapler", "validate", dmg]);
      }

    step("Fuses (read back from the packaged programs)");
    checkFuses(system, [
      ...appBundles,
      join(dist, "win-unpacked", `${productName}.exe`),
    ]);

    step("Smoke test of the packaged program (this Mac's architecture)");
    const hostApp = join(
      dist,
      system.arch === "arm64" ? "mac-arm64" : "mac",
      `${productName}.app`
    );
    runOrFail(system, "npx", [
      "handijit-desktop",
      "smoke",
      "--app",
      join(hostApp, "Contents", "MacOS", productName),
      // The production target: no license is activated on the smoke test's fresh data folder.
      "--activation",
    ]);

    step("Windows: update settings of the unsigned build");
    const winUpdate = system.readText(
      join(dist, "win-unpacked", "resources", "app-update.yml")
    );
    // An unsigned program must not name a publisher, or it would refuse its own updates.
    if (winUpdate.includes("publisherName"))
      fail("app-update.yml names a publisher in an unsigned build");
    if (!winUpdate.includes(urls.feedUrl))
      fail(`app-update.yml does not point at ${urls.feedUrl}`);
    note(`feed ${urls.feedUrl}, no publisher check`);
  }

  // --- 4. Checksums ---
  step("Checksums (SHA-512, base64) and channel files");
  const checksums = await measured();
  const parsed = channelFiles.map((file) =>
    parseChannelFile(system.readText(join(dist, file)))
  );
  if (parsed.some((file) => file.version !== version))
    fail("A channel file names another version.");
  const mismatches = crossCheckChannelFiles(parsed, checksums);
  if (mismatches.length > 0) fail(mismatches.join("\n  "));
  for (const file of artifacts) note(`${file}  ${checksums[file]?.size} B`);
  const records = releaseRecords({
    slug,
    version,
    channel,
    publicUrl: urls.feedUrl,
    notes,
    checksums,
  });

  if (!dryRun && contentKey !== undefined)
    system.writeText(
      builtPath,
      `${JSON.stringify({ version, key: contentKey, checksums } satisfies Built)}\n`
    );

  // --- 5. Upload ---
  step("Upload plan");
  const existing = dryRun
    ? []
    : (
        await persist(system, "the download host", () =>
          ssh(
            `mkdir -p ${urls.remoteDir}/.channel/${version} && ls -1A ${urls.remoteDir}`,
            true
          )
        )
      ).stdout
        .split("\n")
        .filter(Boolean);
  const isOnHost = (file: string): boolean => {
    const there = measureOnHost(
      (command) => ssh(command, true).stdout,
      urls.remoteDir,
      file
    );
    const own = checksums[file];
    return there.sha512 === own?.sha512 && there.size === own.size;
  };
  const uploaded = new Set<string>();
  for (const file of artifacts)
    if (
      existing.includes(file) &&
      (await persist(system, file, () => isOnHost(file)))
    )
      uploaded.add(file);
  const plan = planUpload({
    version,
    artifacts,
    channelFiles,
    remoteDir: urls.remoteDir,
    publicUrl: urls.feedUrl,
    existing: existing.filter((file) => !uploaded.has(file)),
  });
  if (!plan.ok) fail(plan.errors.join("\n  "));
  const steps = (plan as Extract<typeof plan, { ok: true }>).steps;
  for (const item of steps)
    note(
      item.kind === "upload"
        ? uploaded.has(item.file)
          ? `there   ${item.remote} (the same file)`
          : `upload  ${item.file} -> ${item.remote}`
        : `check   ${item.url}`
    );

  if (dryRun) {
    step("Release records (dry run: not sent)");
    for (const record of records)
      note(
        `${record.os}/${record.arch}  ${record.fileUrl}  ${record.fileSize} B  sha512 ${record.sha512.slice(0, 16)}…`
      );
    system.log(
      "\nDry run complete: built, checked and planned. Nothing was uploaded or registered."
    );
    return;
  }
  const token = env["RELEASE_API_TOKEN"]?.trim() ?? "";
  if (token === "") fail("RELEASE_API_TOKEN is not set: nothing was uploaded.");

  for (const item of steps) {
    if (item.kind === "upload") {
      if (uploaded.has(item.file)) continue;
      const isWaiting = channelFiles.includes(item.file);
      await persist(system, `upload of ${item.file}`, (attempt) => {
        // The connection may have dropped after the rename: the file is then in place.
        if (
          attempt > 0 &&
          !isWaiting &&
          ssh(
            `test -e '${item.remote}' && echo there || true`,
            true
          ).stdout.trim() === "there"
        ) {
          if (isOnHost(item.file)) return;
          throw new FinalError(
            `${item.remote} is another file: not overwritten`
          );
        }
        runOrFail(system, "scp", [
          "-o",
          "BatchMode=yes",
          "-q",
          join(dist, item.file),
          `${sshHost}:${item.temp}`,
        ]);
        // A waiting channel file may be sent again; an artifact never lands on another.
        ssh(
          isWaiting
            ? `mv -f '${item.temp}' '${item.remote}'`
            : `mv -n '${item.temp}' '${item.remote}' && test ! -e '${item.temp}'`
        );
      });
      note(`uploaded ${item.remote}`);
      continue;
    }
    const head = (
      await persist(system, `check of ${item.url}`, () =>
        runOrFail(
          system,
          "curl",
          ["-sSIL", "--fail", "-H", "Cache-Control: no-cache", item.url],
          { quiet: true }
        )
      )
    ).stdout;
    const length = /content-length:\s*(\d+)/i.exec(
      head
        .split(/\r?\n\r?\n/)
        .filter(Boolean)
        .at(-1) ?? ""
    )?.[1];
    const expected = (checksums[item.file] as Checksums[string]).size;
    if (length !== undefined && Number(length) !== expected)
      fail(
        `${item.url} answers ${length} bytes, expected ${expected}: stopped before the next step`
      );
    note(
      `checked ${item.url}${length === undefined ? " (no Content-Length through the CDN)" : ""}`
    );
  }

  // --- 6. Draft release records ---
  step("Draft release records at Han Dijit");
  for (const record of records) {
    // A record the endpoint took before the answer was lost answers 409 the next time.
    const response = await persist(system, "the release record", () =>
      system.fetch(urls.releaseApi, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Release-Token": token,
        },
        body: JSON.stringify(record),
      })
    );
    if (response.status === 201)
      note(`${record.os}/${record.arch}: draft created`);
    else if (response.status === 409)
      note(
        `${record.os}/${record.arch}: already recorded (409), left as it is`
      );
    else
      fail(
        `${record.os}/${record.arch}: the release endpoint answered ${response.status}`
      );
  }
  system.log(
    `\n${version} is on the download host and recorded as drafts; no installed program sees it yet. Try` +
      ` it as installed, publish it in the Han Dijit panel (Programlar -> ${slug} -> Sürümler),` +
      ` without a minimum version, then run \`handijit-desktop publish-channel\`.`
  );
};

export { release };
