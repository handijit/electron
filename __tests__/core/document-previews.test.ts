import { beforeEach, describe, expect, test, vi } from "vitest";

vi.mock(
  "electron",
  async () => (await import("../helpers/core-electron")).fakeElectron
);

import {
  createDocumentPreviews,
  registerDocumentProtocol,
} from "../../lib/main/document-previews";
import { DOCUMENT_POLICY } from "../../lib/shared/document-url.constants";
import { protocolHandlers, resetElectron } from "../helpers/core-electron";

beforeEach(() => resetElectron());

const HTML =
  '<style>h1{color:#123}</style><h1 style="margin:0">Fatura</h1><script>parent.hacked=1</script>';

describe("createDocumentPreviews", () => {
  test("should answer each address once", () => {
    let n = 0;
    const previews = createDocumentPreviews({
      token: () => `t${String((n += 1))}`,
    });
    expect(previews.url(HTML)).toBe("hd-doc://preview/t1");
    expect(previews.take("t1")).toBe(HTML);
    expect(previews.take("t1")).toBeNull();
    expect(previews.take("nope")).toBeNull();
  });

  test("should forget an address that was not opened in time", () => {
    let now = 1_000;
    let n = 0;
    const previews = createDocumentPreviews({
      ttlMs: 100,
      now: () => now,
      token: () => `t${String((n += 1))}`,
    });
    previews.url("a");
    previews.url("b");
    now = 1_100;
    expect(previews.take("t1")).toBeNull();
    // A new address sweeps the stale ones.
    previews.url("c");
    expect(previews.take("t2")).toBeNull();
    expect(previews.take("t3")).toBe("c");
  });

  test("should make unguessable tokens by default", () => {
    const previews = createDocumentPreviews();
    expect(previews.url("x")).toMatch(/^hd-doc:\/\/preview\/[0-9a-f-]{36}$/);
  });
});

describe("registerDocumentProtocol", () => {
  const open = (url: string, method = "GET"): Response =>
    (protocolHandlers.get("hd-doc") as (request: Request) => Response)({
      url,
      method,
    } as Request);

  test("should serve a document once, with its own policy and no script", async () => {
    const previews = createDocumentPreviews();
    registerDocumentProtocol(previews);
    const url = previews.url(HTML);
    const response = open(url);
    expect(response.status).toBe(200);
    expect(await response.text()).toBe(HTML);
    expect(response.headers.get("Content-Type")).toBe(
      "text/html; charset=utf-8"
    );
    expect(response.headers.get("Content-Security-Policy")).toBe(
      DOCUMENT_POLICY
    );
    expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    // The document's inline styles apply; nothing of it runs or reaches out.
    expect(DOCUMENT_POLICY).toContain("style-src 'unsafe-inline'");
    expect(DOCUMENT_POLICY).toContain("script-src 'none'");
    expect(DOCUMENT_POLICY).toContain("default-src 'none'");
    expect(DOCUMENT_POLICY).not.toMatch(/unsafe-eval|https?:/);
    expect(open(url).status).toBe(404);
  });

  test("should refuse another host, another method and an unknown token", () => {
    const previews = createDocumentPreviews({ token: () => "t" });
    registerDocumentProtocol(previews);
    previews.url(HTML);
    expect(open("hd-doc://other/t").status).toBe(404);
    expect(open("hd-doc://preview/t", "POST").status).toBe(404);
    expect(open("hd-doc://preview/t").status).toBe(200);
    const refused = open("hd-doc://preview/x");
    expect(refused.headers.get("Content-Security-Policy")).toBe(
      DOCUMENT_POLICY
    );
  });
});
