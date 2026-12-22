import type { Session } from "electron";

import type { SerialPortGuard } from "./serial-port";
import type { UrlPolicy } from "./url-policy";

type SessionGuardsOptions = {
  /** Decides which page counts as the app itself. */
  policy: UrlPolicy;
  /**
   * Permissions the app's own pages may use beside writing to the clipboard, which they always
   * may; like `"notifications"`. Default: none.
   * Screen capture is `"display-capture"` since Electron 45; `"media"` alone does not cover it.
   */
  permissions?: readonly string[];
  /** The program's one serial port (`createSerialPortAccess`). Default: no device at all. */
  serialPort?: Pick<SerialPortGuard, "isGranted">;
  /** The relaxed development CSP, applied to dev server responses. Ignored when packaged. */
  devContentSecurityPolicy?: string;
};

/**
 * What the app's own pages may do in every program: put text on the clipboard ("Kopyala").
 * Reading it (`"clipboard-read"`) stays denied, as another program's text may be a secret.
 */
const ALWAYS_GRANTED = ["clipboard-sanitized-write"] as const;

/** Who asks: the frame's own address, which is not the window's for a sub-frame. */
type Asker = {
  readonly requestingUrl?: string;
  readonly isMainFrame: boolean;
};

/**
 * Denies every permission but the clipboard's write by default, for requests and for silent
 * checks alike, and device pickers but the serial port the user chose. A permission is only for
 * the app's own page: the window and the frame that asks must both be the app's. In development
 * it also puts the CSP on the dev server's responses, which do not pass through the `app://`
 * handler.
 *
 * It takes the session's single `onHeadersReceived` slot when a dev server is in use.
 */
const installSessionGuards = (
  session: Session,
  {
    policy,
    permissions = [],
    serialPort,
    devContentSecurityPolicy,
  }: SessionGuardsOptions
): void => {
  const granted = new Set<string>([
    ...ALWAYS_GRANTED,
    ...permissions,
    ...(serialPort === undefined ? [] : ["serial"]),
  ]);
  const isGranted = (
    permission: string,
    windowUrl: string | undefined,
    { requestingUrl, isMainFrame }: Asker
  ): boolean =>
    granted.has(permission) &&
    windowUrl !== undefined &&
    policy.isTrustedAppUrl(windowUrl) &&
    // Without an address of its own only the main frame is known to be the window's page.
    (requestingUrl === undefined
      ? isMainFrame
      : policy.isTrustedAppUrl(requestingUrl));

  session.setPermissionRequestHandler(
    (webContents, permission, callback, details) => {
      callback(isGranted(permission, webContents.getURL(), details));
    }
  );
  session.setPermissionCheckHandler(
    (webContents, permission, _requestingOrigin, details) =>
      isGranted(permission, webContents?.getURL(), details)
  );
  session.setDevicePermissionHandler(
    (details) => serialPort?.isGranted(details) ?? false
  );

  const devOrigin = policy.devServerUrl;
  if (devOrigin !== undefined && devContentSecurityPolicy !== undefined) {
    session.webRequest.onHeadersReceived(
      { urls: [`${devOrigin}/*`] },
      (details, callback) => {
        callback({
          responseHeaders: {
            ...details.responseHeaders,
            "Content-Security-Policy": [devContentSecurityPolicy],
          },
        });
      }
    );
  }
};

export type { SessionGuardsOptions };
export default installSessionGuards;
