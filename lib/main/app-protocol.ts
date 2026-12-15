import { stat } from "node:fs/promises";
import { extname, join, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";

import { net, protocol } from "electron";

import { APP_HOST, APP_SCHEME } from "../shared/app-url.constants";
import { DOCUMENT_SCHEME } from "../shared/document-url.constants";

type AppProtocolOptions = {
  /** Absolute path of the bundled renderer (the folder that holds `index.html`). */
  root: string;
  /** The Content-Security-Policy header sent with every response. */
  contentSecurityPolicy: string;
  /**
   * Files of the build served with their own Content-Security-Policy instead, by path (`/mail-frame.html`): a
   * document the app frames that needs another policy than the app's, such as untrusted HTML shown with its inline
   * styles but no scripts. Only an existing file matches; a missing one is a 404, never the app's `index.html`.
   */
  documentPolicies?: Readonly<Record<string, string>>;
};

/**
 * Declares `app://` as a standard, secure scheme, and `hd-doc://` (a printout's preview, 1.7) as
 * a standard, secure one that nothing fetches. Must run before the app is ready, once: Electron
 * ignores a second registration, so calling it again would silently drop other schemes.
 */
const registerAppScheme = (): void => {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: APP_SCHEME,
      privileges: { standard: true, secure: true, supportFetchAPI: true },
    },
    { scheme: DOCUMENT_SCHEME, privileges: { standard: true, secure: true } },
  ]);
};

const respond = (status: number, text: string, csp: string): Response =>
  new Response(text, {
    status,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Content-Security-Policy": csp,
      "X-Content-Type-Options": "nosniff",
    },
  });

const isFile = async (path: string): Promise<boolean> =>
  (await stat(path).catch(() => null))?.isFile() ?? false;

/**
 * Serves the bundled renderer from `app://bundle/`. Nothing outside `root` is ever served,
 * and every response carries the CSP. Call it after the app is ready and before a window loads.
 */
const registerAppProtocol = ({
  root,
  contentSecurityPolicy,
  documentPolicies = {},
}: AppProtocolOptions): void => {
  const base = resolve(root);
  for (const [path, policy] of Object.entries(documentPolicies)) {
    if (!path.startsWith("/") || path.includes("\0") || /[\r\n]/.test(policy)) {
      throw new TypeError(
        `registerAppProtocol: documentPolicies entry ${JSON.stringify(path)} must be an absolute path with a one-line policy`
      );
    }
  }

  protocol.handle(APP_SCHEME, async (request) => {
    const url = new URL(request.url);
    if (url.host !== APP_HOST) {
      return respond(404, "Not found", contentSecurityPolicy);
    }
    if (request.method !== "GET" && request.method !== "HEAD") {
      return respond(405, "Method not allowed", contentSecurityPolicy);
    }

    let pathname: string;
    try {
      pathname = decodeURIComponent(url.pathname);
    } catch {
      return respond(400, "Bad request", contentSecurityPolicy);
    }

    const target = resolve(base, `.${pathname}`);
    // Path traversal guard: an encoded "../" or a NUL byte never leaves the renderer build.
    const isInside = target === base || target.startsWith(base + sep);
    if (!isInside || pathname.includes("\0")) {
      return respond(404, "Not found", contentSecurityPolicy);
    }

    let file = target;
    let policy = contentSecurityPolicy;
    if (!(await isFile(target))) {
      // A missing asset is a 404; a missing route is the client router's to resolve.
      if (extname(target) !== "" || Object.hasOwn(documentPolicies, pathname)) {
        return respond(404, "Not found", contentSecurityPolicy);
      }
      file = join(base, "index.html");
    } else if (Object.hasOwn(documentPolicies, pathname)) {
      policy = documentPolicies[pathname] as string;
    }

    const response = await net.fetch(pathToFileURL(file).toString());
    const headers = new Headers(response.headers);
    headers.set("Content-Security-Policy", policy);
    headers.set("X-Content-Type-Options", "nosniff");
    return new Response(response.body, { status: response.status, headers });
  });
};

export type { AppProtocolOptions };
export { registerAppProtocol, registerAppScheme };
