import { join } from "node:path";

import { programUrls, updatePolicyUrl } from "../../shared/program-urls";
import { readProgram } from "../program";
import {
  channelFileText,
  channelOf,
  compareReleases,
  crossCheckChannelFiles,
  parseChannelFile,
  RELEASE_PLATFORMS,
  releaseFiles,
  stagedChannelFile,
} from "../release-plan";
import type { ChannelFile, ChannelFileEntry, Checksums } from "../release-plan";
import { fail, runOrFail } from "./system";
import type { System } from "./system";

const API = "https://api.handijit.com/api";

/** What both commands know of the program in the working directory and its folder on the host. */
const openChannel = (system: System, asked: string | undefined) => {
  const program = readProgram(
    JSON.parse(system.readText(join(system.cwd, "package.json"))) as never
  );
  const { slug } = program;
  const version = asked ?? program.version;
  const channel =
    channelOf(version) ?? fail(`not a release version: ${version}`);
  const { remoteDir, feedUrl } = programUrls(slug);
  const sshHost = system.env["RELEASE_SSH_HOST"]?.trim() || "contabo";
  const ssh = (command: string): string =>
    runOrFail(system, "ssh", ["-o", "BatchMode=yes", sshHost, command], {
      quiet: true,
    }).stdout;
  const { channelFiles } = releaseFiles(slug, version, channel);

  /** The version's files on the host as they are now: their size and SHA-512. */
  const measure = (files: readonly string[]): Checksums =>
    Object.fromEntries(
      files.map((file) => {
        const path = `'${remoteDir}/${file}'`;
        const [size, sha512] = ssh(
          `test -f ${path} && stat -c %s ${path} && openssl dgst -sha512 -binary ${path} | openssl base64 -A`
        ).split("\n") as [string, string];
        return [file, { size: Number(size), sha512: sha512.trim() }];
      })
    );

  /** The version a channel file names on the host; none before the first release. */
  const current = (file: string): string | null =>
    parseChannelFile(ssh(`cat '${remoteDir}/${file}' 2>/dev/null || true`))
      .version || null;

  /** Puts each text in place whole, then reads it back from outside. */
  const put = (texts: readonly (readonly [file: string, text: string])[]) => {
    for (const [file, text] of texts) {
      const temp = `'${remoteDir}/.${file}.uploading'`;
      const bytes = Buffer.from(text).toString("base64");
      ssh(
        `echo ${bytes} | base64 -d > ${temp} && mv -f ${temp} '${remoteDir}/${file}'`
      );
      const seen = runOrFail(
        system,
        "curl",
        ["-sSL", "--fail", "-H", "Cache-Control: no-cache", feedUrl + file],
        { quiet: true }
      ).stdout;
      if (seen !== text)
        fail(`${feedUrl}${file} does not answer what was written`);
      system.log(`  ${feedUrl}${file} -> ${version}`);
    }
  };
  return {
    slug,
    version,
    channel,
    channelFiles,
    remoteDir,
    ssh,
    measure,
    current,
    put,
  };
};

/**
 * Lets the installed programs see a version (`handijit-desktop publish-channel`), the last step
 * of a release: they read what to install from the channel files alone, so `release` leaves
 * those waiting beside the files and this puts them in place, once
 *
 *   1. every platform's release is published in the Han Dijit panel: a draft stops it;
 *   2. the files on the host are the ones the channel files name (measured there again);
 *   3. the channel does not already name a higher version.
 */
const publishChannel = async (
  system: System,
  { version: asked }: { readonly version?: string } = {}
): Promise<void> => {
  const { slug, version, channel, channelFiles, remoteDir, ...host } =
    openChannel(system, asked);
  system.log(`\n> Channel of ${slug} ${version}`);

  const policy = updatePolicyUrl(API, slug) as string;
  for (const { os, arch } of RELEASE_PLATFORMS) {
    const response = await system.fetch(
      `${policy}?os=${os}&arch=${arch}&channel=${channel}`
    );
    const published = response.ok
      ? ((await response.json()) as { latestVersion?: string }).latestVersion
      : undefined;
    if (published !== version)
      fail(
        `${os}/${arch}: the panel publishes ${published ?? "nothing"}, not ${version}: publish it there first` +
          ` (Programlar -> ${slug} -> Sürümler)`
      );
  }

  const texts = channelFiles.map((file) => {
    const path = `${remoteDir}/${stagedChannelFile(version, file)}`;
    return [file, host.ssh(`cat '${path}'`)] as const;
  });
  const parsed = texts.map(([, text]) => parseChannelFile(text));
  if (parsed.some((file) => file.version !== version || !file.files.length))
    fail(`the waiting channel files are not ${version}'s`);
  const mismatches = crossCheckChannelFiles(
    parsed,
    host.measure(parsed.flatMap(({ files }) => files.map(({ url }) => url)))
  );
  if (mismatches.length > 0) fail(mismatches.join("\n  "));

  for (const file of channelFiles) {
    const now = host.current(file);
    if (now !== null && compareReleases(now, version) > 0)
      fail(`${file} already names ${now}: rollback-channel goes back`);
  }
  host.put(texts);
  system.log(`\n${slug} ${version} reaches the installed programs.`);
};

/**
 * Takes the channel back to an earlier version (`handijit-desktop rollback-channel --to
 * <version>`): the channel files written anew from that version's files on the host. A program
 * already on the newer version stays there (the updater never goes down); the panel's release is
 * withdrawn there.
 */
const rollbackChannel = (
  system: System,
  { to }: { readonly to: string }
): void => {
  const { slug, version, channelFiles, ...host } = openChannel(system, to);
  system.log(`\n> Channel of ${slug} back to ${version}`);
  for (const file of channelFiles) {
    const now = host.current(file);
    if (now !== null && compareReleases(now, version) < 0)
      fail(
        `${file} names ${now}, below ${version}: publish-channel goes forward`
      );
  }
  const releaseDate = new Date(system.now()).toISOString();
  const archives = {
    mac: ["mac-x64.zip", "mac-arm64.zip"],
    win: ["win-x64.exe"],
  };
  host.put(
    channelFiles.map((file) => {
      const names = archives[file.endsWith("-mac.yml") ? "mac" : "win"].map(
        (end) => `${slug}-${version}-${end}`
      );
      const measured = host.measure(names);
      const files = names.map(
        (url) => ({ url, ...measured[url] }) as ChannelFileEntry
      );
      const content: ChannelFile = { version, files };
      return [file, channelFileText(content, releaseDate)] as const;
    })
  );
  system.log(
    `\nNew installs and updates of ${slug} get ${version}. Withdraw the newer version in the panel.`
  );
};

export { publishChannel, rollbackChannel };
