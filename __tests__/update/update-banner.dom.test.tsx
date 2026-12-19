import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";

import UpdateBanner from "../../lib/update-ui/update-banner";
import { createFakeClient } from "../helpers/update-client";
import { INFO, makeState, policyOf } from "../helpers/update-fixtures";

const PROGRESS = {
  percent: 40.7,
  transferredBytes: 40 * 1024 * 1024,
  totalBytes: 100 * 1024 * 1024,
  bytesPerSecond: 10,
};
const ERROR = { code: "OFFLINE", message: "İnternet yok." } as const;

afterEach(cleanup);

const renderWith = (
  state: ReturnType<typeof makeState> | null,
  props: Partial<Parameters<typeof UpdateBanner>[0]> = {}
) => {
  const fake = createFakeClient(state);
  const view = render(<UpdateBanner client={fake.client} {...props} />);
  return { ...fake, view };
};

const banner = (): HTMLElement | null =>
  document.querySelector<HTMLElement>(".hdu-banner");

describe("UpdateBanner", () => {
  test("should stay quiet while there is nothing to say", () => {
    for (const state of [
      null,
      makeState(),
      makeState({ status: "checking" }),
      makeState({ status: "not-available" }),
      makeState({ status: "unsupported", reason: "unsigned" }),
    ]) {
      renderWith(state);
      expect(banner()).toBeNull();
      expect(screen.getByRole("status").textContent).toBe("");
      cleanup();
    }
  });

  test("should leave a required update to the gate", () => {
    renderWith(
      makeState({
        status: "available",
        update: INFO,
        policy: policyOf("required"),
      })
    );
    expect(banner()).toBeNull();
  });

  test("should offer a published version with its size and notes", () => {
    const { client } = renderWith(
      makeState({ status: "available", update: INFO }),
      {
        releaseNotesUrl: "https://example.com/notes",
        className: "extra",
      }
    );
    const region = screen.getByRole("region", { name: "Program güncellemesi" });
    expect(region.className).toBe("hdu-banner extra");
    expect(region.dataset.placement).toBe("bottom-start");
    expect(region.textContent).toContain("Yeni sürüm (1.5.0) hazır");
    expect(region.textContent).toContain("İndirme boyutu 83,9 MB.");
    expect(screen.getByRole("status").textContent).toBe(
      "Yeni sürüm (1.5.0) hazır"
    );
    const notes = screen.getByRole("link", { name: /Sürüm notları/ });
    expect(notes.getAttribute("href")).toBe("https://example.com/notes");
    expect(notes.getAttribute("target")).toBe("_blank");
    fireEvent.click(screen.getByRole("button", { name: "Güncelle" }));
    expect(client.download).toHaveBeenCalledTimes(1);
  });

  test("should build the notes address from the version and leave out an unknown size", () => {
    renderWith(
      makeState({ status: "available", update: { ...INFO, sizeBytes: null } }),
      { releaseNotesUrl: (version) => `https://example.com/${version}` }
    );
    expect(
      screen.getByRole("link", { name: /Sürüm notları/ }).getAttribute("href")
    ).toBe("https://example.com/1.5.0");
    expect(banner()?.querySelector(".hdu-banner__text")).toBeNull();
  });

  test("should hide on later until there is something new", () => {
    const { set } = renderWith(
      makeState({ status: "available", update: INFO })
    );
    fireEvent.click(screen.getByRole("button", { name: "Sonra" }));
    expect(banner()).toBeNull();
    act(() =>
      set(makeState({ status: "available", update: INFO, revision: 2 }))
    );
    expect(banner()).toBeNull();
    act(() =>
      set(makeState({ status: "downloaded", update: INFO, revision: 3 }))
    );
    expect(banner()?.textContent).toContain(
      "Yeni sürüm (1.5.0) kurulmaya hazır"
    );
  });

  test("should show the download's progress", () => {
    const { set } = renderWith(
      makeState({ status: "downloading", update: INFO, progress: PROGRESS }),
      {
        placement: "bottom-end",
        inset: { inlineStart: "200px", inlineEnd: "1px", blockEnd: "2px" },
      }
    );
    const region = screen.getByRole("region");
    expect(region.dataset.placement).toBe("bottom-end");
    expect(region.style.getPropertyValue("--hdu-banner-start")).toBe("200px");
    expect(region.textContent).toContain("Yeni sürüm (1.5.0) indiriliyor");
    expect(region.querySelector(".hdu-banner__meter")?.textContent).toBe(
      "%40 · 40,0 MB / 100,0 MB"
    );
    expect(screen.queryByRole("button")).toBeNull();
    act(() =>
      set(
        makeState({
          status: "downloading",
          update: INFO,
          revision: 2,
          progress: { ...PROGRESS, totalBytes: 0 },
        })
      )
    );
    expect(region.querySelector(".hdu-banner__meter")?.textContent).toBe("%40");
  });

  test("should restart into the downloaded version", () => {
    const { client, set } = renderWith(
      makeState({ status: "downloaded", update: INFO }),
      { releaseNotesUrl: "https://example.com/notes" }
    );
    expect(banner()?.textContent).toContain("Program kapanıp yeni sürümle");
    fireEvent.click(
      screen.getByRole("button", { name: "Yeniden başlat ve kur" })
    );
    expect(client.install).toHaveBeenCalledTimes(1);
    act(() =>
      set(
        makeState({
          status: "downloaded",
          update: INFO,
          revision: 2,
          isInstallPending: true,
        })
      )
    );
    expect(banner()?.textContent).toContain("Yeniden başlatılıyor…");
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.queryByRole("button", { name: "Sonra" })).toBeNull();
  });

  test("should show a failed download with a retry that downloads again", () => {
    const { client } = renderWith(
      makeState({ status: "error", error: ERROR, update: INFO })
    );
    expect(banner()?.textContent).toContain("Güncellenemedi");
    expect(banner()?.textContent).toContain("İnternet yok.");
    fireEvent.click(screen.getByRole("button", { name: "Yeniden dene" }));
    expect(client.download).toHaveBeenCalledTimes(1);
    expect(client.check).not.toHaveBeenCalled();
    // 2.0: the version's installer on the feed, beside the retry.
    fireEvent.click(
      screen.getByRole("button", { name: "Kurulum dosyasını indir" })
    );
    expect(client.openInstaller).toHaveBeenCalledTimes(1);
  });

  test("should retry a failed check by checking, and close", () => {
    const { client } = renderWith(
      makeState({ status: "error", error: ERROR, update: null })
    );
    expect(
      screen.queryByRole("button", { name: "Kurulum dosyasını indir" })
    ).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Yeniden dene" }));
    expect(client.check).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Kapat" }));
    expect(banner()).toBeNull();
  });

  test("should answer a check the user asked for: checking, then up to date for a moment", async () => {
    vi.useFakeTimers();
    const fake = createFakeClient(makeState({ status: "not-available" }));
    let finish: () => void = () => undefined;
    fake.client.check.mockImplementation(
      () =>
        new Promise((done) => {
          finish = () => done(fake.client.getState());
        })
    );
    const view = render(
      <UpdateBanner client={fake.client} checkRequest={1} upToDateMs={1000} />
    );
    expect(fake.client.check).toHaveBeenCalledTimes(1);
    expect(banner()?.textContent).toContain("Güncellemeler denetleniyor…");
    act(() => fake.set(makeState({ status: "checking", revision: 2 })));
    expect(banner()?.textContent).toContain("Güncellemeler denetleniyor…");
    act(() => fake.set(makeState({ status: "not-available", revision: 3 })));
    // The check has not answered yet: still checking.
    expect(banner()?.textContent).toContain("Güncellemeler denetleniyor…");
    await act(async () => finish());
    expect(banner()?.textContent).toContain("Program güncel (1.4.0)");
    await act(async () => vi.advanceTimersByTime(1000));
    expect(banner()).toBeNull();

    // The same request again asks for nothing; a new one does.
    view.rerender(
      <UpdateBanner client={fake.client} checkRequest={1} upToDateMs={1000} />
    );
    expect(fake.client.check).toHaveBeenCalledTimes(1);
    fake.client.check.mockImplementation(async () => fake.client.getState());
    await act(async () => {
      view.rerender(
        <UpdateBanner client={fake.client} checkRequest={2} upToDateMs={1000} />
      );
    });
    expect(fake.client.check).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByRole("button", { name: "Kapat" }));
    expect(banner()).toBeNull();
  });

  test("should show a check failure in place of an older one", async () => {
    const fake = createFakeClient(
      makeState({ status: "error", error: ERROR, update: null })
    );
    let finish: () => void = () => undefined;
    fake.client.check.mockImplementation(
      () =>
        new Promise((done) => {
          finish = () => done(fake.client.getState());
        })
    );
    render(<UpdateBanner client={fake.client} checkRequest={5} />);
    expect(banner()?.textContent).toContain("Güncellemeler denetleniyor…");
    await act(async () => finish());
    expect(banner()?.textContent).toContain("İnternet yok.");
  });

  test("2.0: should say why a build cannot update itself, with the installer when one is known", async () => {
    const fake = createFakeClient(
      makeState({ status: "unsupported", reason: "unsigned", update: INFO })
    );
    await act(async () => {
      render(<UpdateBanner client={fake.client} checkRequest={1} />);
    });
    expect(banner()?.textContent).toContain(
      "Bu kurulum kendini güncelleyemiyor. Kurulum dosyasını indirip çalıştırın"
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Kurulum dosyasını indir" })
    );
    expect(fake.client.openInstaller).toHaveBeenCalledTimes(1);
    cleanup();
    const bare = createFakeClient(
      makeState({ status: "unsupported", reason: "platform", update: null })
    );
    await act(async () => {
      render(<UpdateBanner client={bare.client} checkRequest={1} />);
    });
    expect(banner()?.textContent).toContain(
      "Yeni sürüm için Han Dijit'e başvurun"
    );
    expect(
      screen.queryByRole("button", { name: "Kurulum dosyasını indir" })
    ).toBeNull();
  });

  test("should stay quiet when the check cannot even be asked", async () => {
    const fake = createFakeClient(makeState());
    fake.client.check.mockRejectedValue(new Error("no bridge"));
    await act(async () => {
      render(<UpdateBanner client={fake.client} checkRequest={1} />);
    });
    expect(banner()).toBeNull();
  });

  test("should keep showing checking from idle until the check answers", () => {
    const fake = createFakeClient(makeState());
    fake.client.check.mockImplementation(() => new Promise(() => undefined));
    render(<UpdateBanner client={fake.client} checkRequest={1} />);
    expect(banner()?.textContent).toContain("Güncellemeler denetleniyor…");
  });

  test("should drop the answer of a check the component no longer waits for", async () => {
    const fake = createFakeClient(makeState({ status: "not-available" }));
    let finish: () => void = () => undefined;
    let refuse: () => void = () => undefined;
    fake.client.check
      .mockImplementationOnce(
        () => new Promise((done) => (finish = () => done(null)))
      )
      .mockImplementationOnce(
        () => new Promise((_, fail) => (refuse = () => fail(new Error("x"))))
      );
    const view = render(<UpdateBanner client={fake.client} checkRequest={1} />);
    view.rerender(<UpdateBanner client={fake.client} checkRequest={2} />);
    view.unmount();
    await act(async () => {
      finish();
      refuse();
    });
    expect(banner()).toBeNull();
  });

  test("should ask for nothing with a zero request", () => {
    const { client } = renderWith(makeState({ status: "not-available" }), {
      checkRequest: 0,
    });
    expect(client.check).not.toHaveBeenCalled();
    expect(banner()).toBeNull();
  });

  test("should take any of its texts from labels", () => {
    renderWith(makeState({ status: "available", update: INFO }), {
      labels: { bannerUpdate: "Update" },
    });
    expect(screen.getByRole("button", { name: "Update" })).toBeTruthy();
  });

  test("should never turn a refused click into an unhandled rejection", async () => {
    const { client } = renderWith(
      makeState({ status: "available", update: INFO })
    );
    client.download.mockRejectedValue(new Error("no bridge"));
    fireEvent.click(screen.getByRole("button", { name: "Güncelle" }));
    await act(async () => undefined);
    expect(client.download).toHaveBeenCalledTimes(1);
  });
});
