/**
 * A printout's preview (1.7): main serves the document's HTML from `hd-doc://preview/<token>` with
 * its own policy, so the app's `style-src 'self'` does not strip the document's inline styles and
 * no script of it ever runs. The app's window allows the scheme in `frame-src` only.
 */
const DOCUMENT_SCHEME = "hd-doc" as const;
const DOCUMENT_HOST = "preview" as const;

/**
 * A document's own policy: its inline styles, images and fonts from `data:` or the scheme, and
 * nothing else; no script, no request, no form, no `<base>`.
 */
const DOCUMENT_POLICY = [
  "default-src 'none'",
  "style-src 'unsafe-inline'",
  `img-src data: ${DOCUMENT_SCHEME}:`,
  `font-src data: ${DOCUMENT_SCHEME}:`,
  "script-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join("; ");

export { DOCUMENT_HOST, DOCUMENT_POLICY, DOCUMENT_SCHEME };
