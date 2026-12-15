import { randomUUID } from "node:crypto";

import { protocol } from "electron";

import {
  DOCUMENT_HOST,
  DOCUMENT_POLICY,
  DOCUMENT_SCHEME,
} from "../shared/document-url.constants";

type DocumentPreviewsOptions = {
  /** How long a preview's address answers before it is opened. Default 60 seconds. */
  ttlMs?: number;
  /** The clock in milliseconds. Default `Date.now`. */
  now?: () => number;
  /** A new token. Default `crypto.randomUUID`. */
  token?: () => string;
};

/** The documents waiting to be shown, each behind a one-time address. */
type DocumentPreviews = {
  /** Keeps `html` and answers its `hd-doc://preview/<token>` address: opened once, soon. */
  readonly url: (html: string) => string;
  /** The document of `token`, once: a second read, a stale or an unknown token is null. */
  readonly take: (token: string) => string | null;
};

const createDocumentPreviews = ({
  ttlMs = 60_000,
  now = Date.now,
  token = randomUUID,
}: DocumentPreviewsOptions = {}): DocumentPreviews => {
  const waiting = new Map<string, { html: string; until: number }>();
  const sweep = (at: number): void => {
    for (const [key, entry] of waiting)
      if (entry.until <= at) waiting.delete(key);
  };
  return {
    url: (html) => {
      const at = now();
      sweep(at);
      const key = token();
      waiting.set(key, { html, until: at + ttlMs });
      return `${DOCUMENT_SCHEME}://${DOCUMENT_HOST}/${key}`;
    },
    take: (key) => {
      const entry = waiting.get(key);
      waiting.delete(key);
      return entry === undefined || entry.until <= now() ? null : entry.html;
    },
  };
};

const respond = (status: number, body: string, type: string): Response =>
  new Response(body, {
    status,
    headers: {
      "Content-Type": type,
      "Content-Security-Policy": DOCUMENT_POLICY,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "no-store",
    },
  });

/**
 * Serves `hd-doc://preview/<token>` from `previews`, each address once, with the document's own
 * policy (`DOCUMENT_POLICY`). Call it after the app is ready (`startApp` does).
 */
const registerDocumentProtocol = (previews: DocumentPreviews): void => {
  protocol.handle(DOCUMENT_SCHEME, (request) => {
    const url = new URL(request.url);
    const key = url.pathname.slice(1);
    const html =
      request.method === "GET" && url.host === DOCUMENT_HOST
        ? previews.take(key)
        : null;
    return html === null
      ? respond(404, "Not found", "text/plain; charset=utf-8")
      : respond(200, html, "text/html; charset=utf-8");
  });
};

export type { DocumentPreviews, DocumentPreviewsOptions };
export { createDocumentPreviews, registerDocumentProtocol };
