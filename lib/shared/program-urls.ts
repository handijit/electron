// The addresses of a Han Dijit program, all from its slug: pure, so main and the build share them.

/** The addresses of a program at Han Dijit, all from its slug. */
type ProgramUrls = {
  /** electron-updater's generic feed on the download host. */
  readonly feedUrl: string;
  /** The program's page on handijit.com: the manual download the update gate offers. */
  readonly downloadPageUrl: string;
  /** The download host's folder on the server. */
  readonly remoteDir: string;
  /** handijit-api's release endpoint (draft records). */
  readonly releaseApi: string;
};

const programUrls = (slug: string): ProgramUrls => ({
  feedUrl: `https://indir.handijit.com/${slug}/`,
  downloadPageUrl: `https://www.handijit.com/programlar/${slug}`,
  remoteDir: `/opt/downloads/${slug}`,
  releaseApi: `https://api.handijit.com/api/release/products/${slug}/releases`,
});

/** handijit's minimum-version policy of a program; none for a target that is not https. */
const updatePolicyUrl = (apiBaseUrl: string, slug: string): string | null =>
  apiBaseUrl.startsWith("https://")
    ? `${apiBaseUrl}/public/products/${slug}/update-policy`
    : null;

export type { ProgramUrls };
export { programUrls, updatePolicyUrl };
