import type { Contract } from "@handijitcom/electron";
import type { AppContext } from "@handijitcom/electron/main";

import { programUrls, updatePolicyUrl } from "../shared/program-urls";
import createUpdater from "./create-updater";
import type { Updater, UpdaterEngine } from "./types";
import registerUpdateIpc from "./update-ipc";

/** Options of `startProgramUpdater`. */
type ProgramUpdaterOptions = {
  /** The program's slug: the feed on indir.handijit.com and the policy's product. */
  readonly slug: string;
  /** handijit-api's base of this build (`/api` included); the policy is read only over https. */
  readonly apiBaseUrl: string;
  /** electron-updater's `autoUpdater`. */
  readonly engine: UpdaterEngine;
  /** The started app (`startApp`'s context): its logger, its URL policy, its start after its own end. */
  readonly context: Pick<AppContext<Contract>, "logger" | "policy"> &
    Partial<Pick<AppContext<Contract>, "onReopen">>;
};

/**
 * A Han Dijit program's updater in one call (ELECTRON_APP section 11): the generic feed
 * `indir.handijit.com/<slug>/`, the program page as the manual download, handijit's
 * minimum-version policy (none for a local http target), the update channels registered, the
 * first check started. The download waits for the user's click (`autoDownload: false`); an
 * unpackaged or ad-hoc signed build says it cannot update itself.
 */
const startProgramUpdater = ({
  slug,
  apiBaseUrl,
  engine,
  context,
}: ProgramUpdaterOptions): Updater => {
  const urls = programUrls(slug);
  const policyUrl = updatePolicyUrl(apiBaseUrl, slug);
  const updater = createUpdater({
    engine,
    feedUrl: urls.feedUrl,
    logger: context.logger,
    ...(policyUrl === null ? {} : { policy: { url: policyUrl } }),
  });
  context.onReopen?.(updater.mayReopen);
  registerUpdateIpc({ updater, policy: context.policy });
  void updater.start();
  return updater;
};

export type { ProgramUpdaterOptions };
export default startProgramUpdater;
