import { useUpdate } from "@handijitcom/electron/update-react";
import type {
  UpdateClient,
  UpdateState,
} from "@handijitcom/electron/update-react";
import {
  Button,
  IconButton,
  Progress,
  TextLink,
  UISize,
  UIVariant,
} from "@handijitcom/ui";
import { useEffect, useMemo, useState } from "react";
import type { CSSProperties, ReactElement, ReactNode } from "react";

import { formatBytes, formatPercent } from "./format.helper";
import {
  CheckIcon,
  CloseIcon,
  DownloadIcon,
  RestartIcon,
  UpgradeIcon,
  WarningIcon,
} from "./icons";
import DEFAULT_UPDATE_LABELS from "./labels.constants";
import type { UpdateLabels } from "./labels.constants";

type UpdateBannerProps = {
  /** The client to read from. Default: the page's `updateClient`. */
  client?: UpdateClient;
  /**
   * The page with the release notes, opened in a new window (the program's link handling sends
   * it to the browser). A function receives the version on offer.
   */
  releaseNotesUrl?: string | ((version: string) => string);
  /**
   * Change it (a counter, a timestamp) when the user asks for a check, from a menu item for
   * example: the banner then runs the check and says how it went, "up to date" included. `0`
   * and `undefined` ask for nothing.
   */
  checkRequest?: number;
  /** The corner it stands in. Default: `bottom-start`. */
  placement?: "bottom-start" | "bottom-end";
  /** CSS lengths that move it off the window's edges (a sidebar's width). */
  inset?: { inlineStart?: string; inlineEnd?: string; blockEnd?: string };
  /** How long "up to date" stays after a check the user asked for, in milliseconds. Default: 5 seconds. */
  upToDateMs?: number;
  /** Replaces any of the Turkish texts. */
  labels?: Partial<UpdateLabels>;
  /** Added to the root element. */
  className?: string;
};

/** The outcome of a check the user asked for; `null` once it has nothing more to say. */
type Feedback = { readonly phase: "checking" } | { readonly phase: "done" };

type BannerBody = {
  /** What the banner is about: the key that "later" hides until it changes. */
  key: string;
  icon: ReactNode;
  title: string;
  note?: ReactNode;
  detail?: ReactNode;
  actions?: ReactNode;
  /** Whether a close button stands in the corner (states without a "later"). */
  isClosable: boolean;
};

const DEFAULT_UP_TO_DATE_MS = 5000;

// A click must never become an unhandled rejection: without a bridge there is simply no answer.
const run = (action: () => Promise<unknown>) => (): void => {
  void action().catch(() => undefined);
};

const progressLine = (
  percent: string,
  transferredBytes: number,
  totalBytes: number
): string =>
  totalBytes > 0
    ? `${percent} · ${formatBytes(transferredBytes)} / ${formatBytes(totalBytes)}`
    : percent;

/**
 * The update notice of every screen: a small card in a corner of the window that never blocks
 * the program. "Yeni sürüm (1.5.0) hazır" with "Güncelle" and the release notes when a version
 * is published, the progress while it downloads, "Yeniden başlat ve kur" when it is ready, the
 * failure with "Yeniden dene". "Sonra" hides it until there is something new to say. With
 * `checkRequest` it also answers a check the user asked for: checking, up to date, or why not.
 *
 * While an update is required it draws nothing: `UpdateGate` covers the window then. Mount it
 * once, next to the program. Needs the styles of `@handijitcom/ui` and
 * `@handijitcom/electron/styles.css`.
 */
const UpdateBanner = ({
  client,
  releaseNotesUrl,
  checkRequest,
  placement = "bottom-start",
  inset,
  upToDateMs = DEFAULT_UP_TO_DATE_MS,
  labels,
  className,
}: UpdateBannerProps): ReactElement => {
  const { state, check, download, install, openInstaller } = useUpdate(client);
  const text = useMemo(
    () => ({ ...DEFAULT_UPDATE_LABELS, ...labels }),
    [labels]
  );
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [dismissed, setDismissed] = useState<string | null>(null);

  // A new request shows "checking" from its first frame and brings back a hidden banner.
  const [seenRequest, setSeenRequest] = useState<number | undefined>(undefined);
  if (checkRequest !== seenRequest) {
    setSeenRequest(checkRequest);
    if (checkRequest !== undefined && checkRequest !== 0) {
      setDismissed(null);
      setFeedback({ phase: "checking" });
    }
  }

  // A check the user asked for: run it here, so that its answer is known to belong to it.
  useEffect(() => {
    if (checkRequest === undefined || checkRequest === 0) return;
    let isCurrent = true;
    check().then(
      () => {
        if (isCurrent) setFeedback({ phase: "done" });
      },
      () => {
        // No bridge: nothing can be said.
        if (isCurrent) setFeedback(null);
      }
    );
    return () => {
      isCurrent = false;
    };
  }, [checkRequest, check]);

  // "Up to date" is news for a moment only.
  const isUpToDateShown =
    feedback?.phase === "done" && state?.status === "not-available";
  useEffect(() => {
    if (!isUpToDateShown) return;
    const timer = setTimeout(() => setFeedback(null), upToDateMs);
    return () => clearTimeout(timer);
  }, [isUpToDateShown, upToDateMs]);

  const releaseNotesOf = (version: string): ReactNode =>
    releaseNotesUrl === undefined ? null : (
      <TextLink
        href={
          typeof releaseNotesUrl === "string"
            ? releaseNotesUrl
            : releaseNotesUrl(version)
        }
        target="_blank"
        rel="noopener noreferrer"
        size="sm"
      >
        {text.releaseNotes}
      </TextLink>
    );

  const later = (key: string): ReactNode => (
    <Button
      type="button"
      variant={UIVariant.GHOST}
      size={UISize.SMALL}
      onClick={() => {
        setDismissed(key);
        setFeedback(null);
      }}
    >
      {text.bannerLater}
    </Button>
  );

  const checking = (current: UpdateState): BannerBody => ({
    key: `checking:${current.revision}`,
    icon: <UpgradeIcon />,
    title: text.bannerChecking,
    detail: <Progress size="xs" label={text.bannerChecking} />,
    isClosable: false,
  });

  const bodyOf = (current: UpdateState): BannerBody | null => {
    switch (current.status) {
      case "available": {
        const key = `available:${current.update.version}`;
        return {
          key,
          icon: <DownloadIcon />,
          title: text.bannerAvailable(current.update.version),
          note:
            current.update.sizeBytes === null
              ? null
              : text.downloadSize(formatBytes(current.update.sizeBytes)),
          actions: (
            <>
              <Button
                type="button"
                variant={UIVariant.PRIMARY}
                size={UISize.SMALL}
                startIcon={<DownloadIcon />}
                onClick={run(download)}
              >
                {text.bannerUpdate}
              </Button>
              {releaseNotesOf(current.update.version)}
              {later(key)}
            </>
          ),
          isClosable: false,
        };
      }

      case "downloading": {
        const percent = formatPercent(current.progress.percent);
        return {
          key: `downloading:${current.update.version}`,
          icon: <DownloadIcon />,
          title: text.bannerDownloading(current.update.version),
          detail: (
            <>
              <Progress
                size="sm"
                value={current.progress.percent}
                max={100}
                label={text.downloading}
                valueText={percent}
              />
              <span className="hdu-banner__meter" aria-hidden="true">
                {progressLine(
                  percent,
                  current.progress.transferredBytes,
                  current.progress.totalBytes
                )}
              </span>
            </>
          ),
          isClosable: false,
        };
      }

      case "downloaded": {
        const key = `downloaded:${current.update.version}`;
        return {
          key,
          icon: <RestartIcon />,
          title: current.isInstallPending
            ? text.restarting
            : text.bannerDownloaded(current.update.version),
          note: current.isInstallPending ? null : text.bannerRestartNote,
          actions: (
            <>
              <Button
                type="button"
                variant={UIVariant.PRIMARY}
                size={UISize.SMALL}
                startIcon={<RestartIcon />}
                isLoading={current.isInstallPending}
                onClick={run(install)}
              >
                {text.bannerInstall}
              </Button>
              {current.isInstallPending ? null : (
                <>
                  {releaseNotesOf(current.update.version)}
                  {later(key)}
                </>
              )}
            </>
          ),
          isClosable: false,
        };
      }

      case "error":
        // The updater shows a failure only when someone asked: a click, a required update.
        return feedback?.phase === "checking" && current.update === null
          ? checking(current)
          : {
              key: `error:${current.revision}`,
              icon: <WarningIcon />,
              title: text.errorTitle,
              note: current.error.message,
              actions: (
                <>
                  <Button
                    type="button"
                    variant={UIVariant.SECONDARY}
                    size={UISize.SMALL}
                    // With an update at hand the failure was a download: get it again.
                    onClick={run(current.update === null ? check : download)}
                  >
                    {text.retry}
                  </Button>
                  {current.update?.installerUrl == null ? null : (
                    <Button
                      type="button"
                      variant={UIVariant.SECONDARY}
                      size={UISize.SMALL}
                      startIcon={<DownloadIcon />}
                      onClick={run(openInstaller)}
                    >
                      {text.downloadInstaller}
                    </Button>
                  )}
                </>
              ),
              isClosable: true,
            };

      case "unsupported":
        return feedback === null
          ? null
          : {
              key: "unsupported",
              icon: <WarningIcon />,
              title: text.unsupported,
              ...(current.update?.installerUrl == null
                ? { note: text.cannotSelfUpdateContact }
                : {
                    note: text.cannotSelfUpdate,
                    actions: (
                      <Button
                        type="button"
                        variant={UIVariant.SECONDARY}
                        size={UISize.SMALL}
                        startIcon={<DownloadIcon />}
                        onClick={run(openInstaller)}
                      >
                        {text.downloadInstaller}
                      </Button>
                    ),
                  }),
              isClosable: true,
            };

      case "not-available":
        if (feedback?.phase === "checking") return checking(current);
        return isUpToDateShown
          ? {
              key: `not-available:${current.revision}`,
              icon: <CheckIcon />,
              title: text.bannerUpToDate(current.currentVersion),
              isClosable: true,
            }
          : null;

      default:
        // idle, checking: news only for the user who asked.
        return feedback === null ? null : checking(current);
    }
  };

  const body =
    state === null || state.policy.verdict === "required"
      ? null
      : bodyOf(state);
  const isShown = body !== null && body.key !== dismissed;

  const style = {
    "--hdu-banner-start": inset?.inlineStart,
    "--hdu-banner-end": inset?.inlineEnd,
    "--hdu-banner-bottom": inset?.blockEnd,
  } as CSSProperties;

  return (
    <>
      {isShown ? (
        <section
          className={["hdu-banner", className]
            .filter((name) => name !== undefined)
            .join(" ")}
          data-status={state?.status}
          data-placement={placement}
          aria-label={text.bannerRegion}
          style={style}
        >
          <div className="hdu-banner__head">
            <span className="hdu-banner__icon">{body.icon}</span>
            <div className="hdu-banner__body">
              <p className="hdu-banner__title">{body.title}</p>
              {body.note === undefined || body.note === null ? null : (
                <p className="hdu-banner__text">{body.note}</p>
              )}
            </div>
            {body.isClosable ? (
              <IconButton
                variant="ghost"
                size="sm"
                label={text.bannerClose}
                icon={<CloseIcon />}
                onClick={() => {
                  setDismissed(body.key);
                  setFeedback(null);
                }}
              />
            ) : null}
          </div>
          {body.detail === undefined ? null : (
            <div className="hdu-banner__detail">{body.detail}</div>
          )}
          {body.actions === undefined ? null : (
            <div className="hdu-banner__actions">{body.actions}</div>
          )}
        </section>
      ) : null}
      <span role="status" className="hdu-sr-only">
        {isShown ? body.title : ""}
      </span>
    </>
  );
};

export type { UpdateBannerProps };
export default UpdateBanner;
