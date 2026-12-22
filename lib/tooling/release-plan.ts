// The pure parts of a program's local release (`handijit-desktop release`): version and
// CHANGELOG, file names, channel files, the upload order and the release records.

/** `MAJOR.MINOR.PATCH`, or a beta pre-release `MAJOR.MINOR.PATCH-beta.N` (ELECTRON_APP section 18). */
const VERSION =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-beta\.(0|[1-9]\d*))?$/;

/** A CHANGELOG heading: `## 1.2.0 (2026-11-28)`, or `## 1.2.0 (yayımlanmadı)` before the release. */
const HEADING =
  /^## (\S+)(?:\s+\((\d{4}-\d{2}-\d{2})\)|\s+\(yayımlanmadı\))?\s*$/;

type ChangelogEntry = {
  readonly version: string;
  readonly date: string | null;
  readonly body: string;
};
type ReleaseChannel = "stable" | "beta";
type ChannelFileEntry = {
  readonly url: string;
  readonly sha512: string;
  readonly size: number;
};
type ChannelFile = {
  readonly version: string;
  readonly files: readonly ChannelFileEntry[];
};
type Checksums = Readonly<
  Record<string, { readonly sha512: string; readonly size: number }>
>;

/** The channel a version goes out on; none for a text that is no release version. */
const channelOf = (version: string): ReleaseChannel | null => {
  const match = VERSION.exec(version);
  if (match === null) return null;
  return match[4] === undefined ? "stable" : "beta";
};

/**
 * Orders two release versions (below 0: the first is earlier; a beta comes before its release).
 * Written here: `api-client`, whose comparison the updater uses, is an optional peer the command
 * runs without.
 */
const compareReleases = (first: string, second: string): number => {
  const parts = (version: string): number[] => {
    const [, major, minor, patch, beta] = VERSION.exec(
      version
    ) as RegExpExecArray;
    return [major, minor, patch, beta ?? Infinity].map(Number);
  };
  const other = parts(second);
  return (
    parts(first)
      .map((part, index) => Math.sign(part - (other[index] as number)))
      .find((sign) => sign > 0 || sign < 0) ?? 0
  );
};

/** The platforms a release has a record for. */
const RELEASE_PLATFORMS = [
  { os: "macos", arch: "arm64" },
  { os: "macos", arch: "x64" },
  { os: "windows", arch: "x64" },
] as const;

/** The entries of a CHANGELOG, newest first; an entry not yet released has no date. */
const parseChangelog = (text: string): ChangelogEntry[] => {
  const entries: { version: string; date: string | null; body: string }[] = [];
  let current: (typeof entries)[number] | null = null;
  for (const line of text.split(/\r?\n/)) {
    const heading = HEADING.exec(line);
    if (heading !== null) {
      current = {
        version: heading[1] as string,
        date: heading[2] ?? null,
        body: "",
      };
      entries.push(current);
    } else if (line.startsWith("## ")) current = null;
    else if (current !== null) current.body += `${line}\n`;
  }
  return entries.map((entry) => ({ ...entry, body: entry.body.trim() }));
};

type VersionCheck =
  | {
      readonly ok: true;
      readonly channel: ReleaseChannel;
      readonly notes: string;
    }
  | { readonly ok: false; readonly errors: readonly string[] };

/**
 * Checks the version about to be released against the CHANGELOG: a valid version, the newest
 * entry, dated (a dry run may go without the date), with notes, listed once.
 */
const checkVersion = ({
  version,
  changelog,
  requireDate = true,
}: {
  readonly version: string;
  readonly changelog: string;
  readonly requireDate?: boolean;
}): VersionCheck => {
  const errors: string[] = [];
  const match = VERSION.exec(version);
  if (match === null)
    errors.push(
      `version ${version} is not MAJOR.MINOR.PATCH or MAJOR.MINOR.PATCH-beta.N`
    );
  const entries = parseChangelog(changelog);
  const top = entries[0];
  if (top === undefined) errors.push("CHANGELOG.md has no entry");
  else if (top.version !== version)
    errors.push(
      `the newest CHANGELOG entry is ${top.version}, package.json says ${version}`
    );
  else {
    if (top.date === null && requireDate)
      errors.push(
        `the CHANGELOG entry of ${version} has no date (write the release day)`
      );
    if (top.body === "")
      errors.push(`the CHANGELOG entry of ${version} has no notes`);
  }
  if (entries.filter((entry) => entry.version === version).length > 1)
    errors.push(`CHANGELOG.md lists ${version} twice`);
  if (errors.length > 0) return { ok: false, errors };
  return {
    ok: true,
    channel: match?.[4] === undefined ? "stable" : "beta",
    notes: (top as ChangelogEntry).body,
  };
};

const artifactName = (
  slug: string,
  version: string,
  os: "mac" | "win",
  arch: string,
  ext: string
): string => `${slug}-${version}-${os}-${arch}.${ext}`;

/**
 * Every file one release puts on the download host: the installers and update archives (with
 * their blockmaps), then the channel files that make the programs see the version. The dmg
 * stays out of the channel file (it is stapled after the build): the macOS updater uses the zip.
 */
const releaseFiles = (
  slug: string,
  version: string,
  channel: ReleaseChannel
): { readonly artifacts: string[]; readonly channelFiles: string[] } => {
  const name = (os: "mac" | "win", arch: string, ext: string) =>
    artifactName(slug, version, os, arch, ext);
  const prefix = channel === "beta" ? "beta" : "latest";
  return {
    artifacts: [
      name("mac", "arm64", "dmg"),
      name("mac", "x64", "dmg"),
      name("mac", "arm64", "zip"),
      `${name("mac", "arm64", "zip")}.blockmap`,
      name("mac", "x64", "zip"),
      `${name("mac", "x64", "zip")}.blockmap`,
      name("win", "x64", "exe"),
      `${name("win", "x64", "exe")}.blockmap`,
    ],
    channelFiles: [`${prefix}-mac.yml`, `${prefix}.yml`],
  };
};

const unquote = (value: string): string =>
  value.trim().replace(/^(['"])(.*)\1$/, "$2");

/**
 * Reads an electron-builder channel file (`latest.yml`, `latest-mac.yml`): the version and each
 * file's url, sha512 and size. The format is electron-builder's own flat YAML.
 */
const parseChannelFile = (text: string): ChannelFile => {
  let version = "";
  const files: ChannelFileEntry[] = [];
  let entry: { url?: string; sha512?: string; size?: number } | null = null;
  let isInFiles = false;
  const flush = (): void => {
    if (
      entry?.url !== undefined &&
      entry.sha512 !== undefined &&
      entry.size !== undefined
    )
      files.push({ url: entry.url, sha512: entry.sha512, size: entry.size });
    entry = null;
  };
  for (const line of text.split(/\r?\n/)) {
    const top = /^([A-Za-z]\w*):\s*(.*)$/.exec(line);
    if (top !== null) {
      flush();
      isInFiles = top[1] === "files";
      if (top[1] === "version") version = unquote(top[2] as string);
      continue;
    }
    if (!isInFiles) continue;
    const item = /^\s*(-\s+)?(url|sha512|size|blockMapSize):\s*(.*)$/.exec(
      line
    );
    if (item === null) continue;
    if (item[1] !== undefined) flush();
    const current: { url?: string; sha512?: string; size?: number } =
      entry ?? {};
    entry = current;
    const value = unquote(item[3] as string);
    if (item[2] === "url") current.url = value;
    if (item[2] === "sha512") current.sha512 = value;
    if (item[2] === "size") current.size = Number(value);
  }
  flush();
  return { version, files };
};

/** An electron-builder channel file's text, as the updater reads it. */
const channelFileText = (
  { version, files }: ChannelFile,
  releaseDate: string
): string => {
  const [first] = files as readonly [ChannelFileEntry];
  return [
    `version: ${version}`,
    "files:",
    ...files.flatMap(({ url, sha512, size }) => [
      `  - url: ${url}`,
      `    sha512: ${sha512}`,
      `    size: ${String(size)}`,
    ]),
    `path: ${first.url}`,
    `sha512: ${first.sha512}`,
    `releaseDate: '${releaseDate}'`,
    "",
  ].join("\n");
};

/** Where a version's channel file waits in the program's folder until it is published. */
const stagedChannelFile = (version: string, file: string): string =>
  `.channel/${version}/${file}`;

type UploadStep =
  | {
      readonly kind: "upload";
      readonly file: string;
      readonly temp: string;
      readonly remote: string;
    }
  | { readonly kind: "check"; readonly file: string; readonly url: string };

type UploadPlan =
  | { readonly ok: true; readonly steps: readonly UploadStep[] }
  | { readonly ok: false; readonly errors: readonly string[] };

const withSlash = (url: string): string =>
  url.endsWith("/") ? url : `${url}/`;

/**
 * The upload in the only safe order: every artifact to a temporary name and renamed in place,
 * each checked from outside, then the channel files to where they wait for `publish-channel`: the
 * installed programs see nothing of a release before that. A file already on the host stops the
 * release: a published file is never overwritten.
 */
const planUpload = ({
  version,
  artifacts,
  channelFiles,
  remoteDir,
  publicUrl,
  existing,
}: {
  readonly version: string;
  readonly artifacts: readonly string[];
  readonly channelFiles: readonly string[];
  readonly remoteDir: string;
  readonly publicUrl: string;
  readonly existing: readonly string[];
}): UploadPlan => {
  const taken = artifacts.filter((file) => existing.includes(file));
  if (taken.length > 0)
    return {
      ok: false,
      errors: taken.map(
        (file) => `${file} is already published; release a higher version`
      ),
    };
  const base = withSlash(publicUrl);
  const upload = (file: string): UploadStep => ({
    kind: "upload",
    file,
    temp: `${remoteDir}/.${file}.uploading`,
    remote: `${remoteDir}/${file}`,
  });
  const check = (file: string): UploadStep => ({
    kind: "check",
    file,
    url: `${base}${file}`,
  });
  return {
    ok: true,
    steps: [
      ...artifacts.map(upload),
      ...artifacts.map(check),
      ...channelFiles.map((file) => ({
        ...upload(file),
        remote: `${remoteDir}/${stagedChannelFile(version, file)}`,
      })),
    ],
  };
};

/** One draft release record of handijit-api's release endpoint. */
type ReleaseRecord = {
  readonly version: string;
  readonly channel: ReleaseChannel;
  readonly os: "macos" | "windows";
  readonly arch: "arm64" | "x64";
  readonly fileUrl: string;
  readonly fileSize: number;
  readonly sha512: string;
  readonly releaseNotes: string;
};

/** The draft records, one per platform: the dmg on macOS, the NSIS exe on Windows. */
const releaseRecords = ({
  slug,
  version,
  channel,
  publicUrl,
  notes,
  checksums,
}: {
  readonly slug: string;
  readonly version: string;
  readonly channel: ReleaseChannel;
  readonly publicUrl: string;
  readonly notes: string;
  readonly checksums: Checksums;
}): ReleaseRecord[] => {
  const base = withSlash(publicUrl);
  return RELEASE_PLATFORMS.map(({ os, arch }) => {
    const file =
      os === "macos"
        ? artifactName(slug, version, "mac", arch, "dmg")
        : artifactName(slug, version, "win", arch, "exe");
    const sum = checksums[file];
    if (sum === undefined) throw new Error(`no checksum for ${file}`);
    return {
      version,
      channel,
      os,
      arch,
      fileUrl: `${base}${file}`,
      fileSize: sum.size,
      sha512: sum.sha512,
      releaseNotes: notes,
    };
  });
};

/** Compares the checksums measured on disk with the channel files; answers the problems. */
const crossCheckChannelFiles = (
  channelFiles: readonly ChannelFile[],
  measured: Checksums
): string[] =>
  channelFiles.flatMap((channelFile) =>
    channelFile.files.flatMap((entry) => {
      const sum = measured[entry.url];
      if (sum === undefined)
        return [`${entry.url} is in a channel file but was not built`];
      if (sum.sha512 !== entry.sha512 || sum.size !== entry.size)
        return [`${entry.url} does not match its channel file`];
      return [];
    })
  );

export type {
  ChangelogEntry,
  ChannelFile,
  ChannelFileEntry,
  Checksums,
  ReleaseChannel,
  ReleaseRecord,
  UploadPlan,
  UploadStep,
  VersionCheck,
};
export {
  artifactName,
  channelFileText,
  channelOf,
  checkVersion,
  compareReleases,
  crossCheckChannelFiles,
  parseChangelog,
  parseChannelFile,
  planUpload,
  RELEASE_PLATFORMS,
  releaseFiles,
  releaseRecords,
  stagedChannelFile,
};
