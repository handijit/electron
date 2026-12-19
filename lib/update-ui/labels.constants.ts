/** Every text the components show. Turkish by default; pass `labels` to change any of them. */
type UpdateLabels = {
  /** The button that asks for a check (shown with `isAlwaysVisible`). */
  check: string;
  /** While the feed is being read. */
  checking: string;
  /** Nothing newer is published. */
  upToDate: string;
  /** This build cannot update itself. */
  unsupported: string;
  /** The button that starts the download. */
  update: (version: string) => string;
  /** The accessible name of the progress bar. */
  downloading: string;
  /** The button that restarts into the downloaded update. */
  restart: string;
  /** While the program is quitting to install. */
  restarting: string;
  /** The button after a failure. */
  retry: string;
  /** Read to screen readers when an update is found. */
  announceAvailable: (version: string) => string;
  /** Read to screen readers, and shown in the gate, when the download is done. */
  announceDownloaded: (version: string) => string;
  /** The gate's heading. */
  gateTitle: string;
  /** The gate's explanation. */
  gateBody: (productName: string) => string;
  /** The label of the running version. */
  installedVersion: string;
  /** The label of the version that will be installed. */
  newVersion: string;
  /** The gate's button that downloads, then restarts. */
  updateNow: string;
  /** The gate's button once the download is done. */
  restartAndUpdate: string;
  /** The gate while the feed is being read. */
  searching: string;
  /** The gate's note about the size of the download. */
  downloadSize: (size: string) => string;
  /** The gate's note that the program restarts by itself after the download. */
  willRestart: string;
  /** The gate when the feed has nothing to install yet. */
  notYetAvailable: string;
  /** A build that cannot update itself, with the new version's installer at hand. */
  cannotSelfUpdate: string;
  /** A build that cannot update itself, and no installer is known (2.0). */
  cannotSelfUpdateContact: string;
  /** The button that downloads the new version's installer from the feed (2.0). */
  downloadInstaller: string;
  /** The heading of the gate's error box. */
  errorTitle: string;
  /** The accessible name of the banner. */
  bannerRegion: string;
  /** The banner's heading when a version can be downloaded. */
  bannerAvailable: (version: string) => string;
  /** The banner's heading while the version downloads. */
  bannerDownloading: (version: string) => string;
  /** The banner's heading once the version is downloaded. */
  bannerDownloaded: (version: string) => string;
  /** The banner's note once the version is downloaded. */
  bannerRestartNote: string;
  /** The banner's button that downloads the version. */
  bannerUpdate: string;
  /** The banner's button that restarts into the downloaded version. */
  bannerInstall: string;
  /** The banner's button that hides it until something changes. */
  bannerLater: string;
  /** The banner's close button. */
  bannerClose: string;
  /** The banner's link to the release notes. */
  releaseNotes: string;
  /** The banner while a check the user asked for runs. */
  bannerChecking: string;
  /** The banner after a check the user asked for found nothing newer. */
  bannerUpToDate: (version: string) => string;
};

const DEFAULT_UPDATE_LABELS: Readonly<UpdateLabels> = {
  check: "Güncellemeleri denetle",
  checking: "Denetleniyor…",
  upToDate: "Program güncel",
  unsupported: "Bu kurulum kendini güncelleyemiyor",
  update: (version) => `Güncelle ${version}`,
  downloading: "Güncelleme indiriliyor",
  restart: "Yeniden başlat",
  restarting: "Yeniden başlatılıyor…",
  retry: "Yeniden dene",
  announceAvailable: (version) =>
    `${version} sürümü yayımlandı. Güncelleyebilirsiniz.`,
  announceDownloaded: (version) =>
    `${version} sürümü indirildi. Kurmak için programı yeniden başlatın.`,
  gateTitle: "Güncelleme gerekli",
  gateBody: (productName) =>
    `${productName} programının kurulu sürümü artık desteklenmiyor. Kullanmaya devam etmek için programı güncelleyin.`,
  installedVersion: "Kurulu sürüm",
  newVersion: "Yeni sürüm",
  updateNow: "Şimdi güncelle",
  restartAndUpdate: "Yeniden başlat ve güncelle",
  searching: "Yeni sürüm aranıyor…",
  downloadSize: (size) => `İndirme boyutu ${size}.`,
  willRestart: "İndirme bitince program kendiliğinden yeniden başlayacak.",
  notYetAvailable:
    "Yeni sürüm bu bilgisayara henüz ulaşmadı. Birkaç dakika içinde yeniden denenecek; sorun sürerse Han Dijit'e başvurun.",
  cannotSelfUpdate:
    "Bu kurulum kendini güncelleyemiyor. Kurulum dosyasını indirip çalıştırın ya da Han Dijit'e başvurun; verileriniz yerinde kalır.",
  cannotSelfUpdateContact:
    "Bu kurulum kendini güncelleyemiyor. Yeni sürüm için Han Dijit'e başvurun; verileriniz yerinde kalır.",
  downloadInstaller: "Kurulum dosyasını indir",
  errorTitle: "Güncellenemedi",
  bannerRegion: "Program güncellemesi",
  bannerAvailable: (version) => `Yeni sürüm (${version}) hazır`,
  bannerDownloading: (version) => `Yeni sürüm (${version}) indiriliyor`,
  bannerDownloaded: (version) => `Yeni sürüm (${version}) kurulmaya hazır`,
  bannerRestartNote:
    "Program kapanıp yeni sürümle yeniden açılacak. Kaydetmediğiniz bir iş varsa önce kaydedin.",
  bannerUpdate: "Güncelle",
  bannerInstall: "Yeniden başlat ve kur",
  bannerLater: "Sonra",
  bannerClose: "Kapat",
  releaseNotes: "Sürüm notları",
  bannerChecking: "Güncellemeler denetleniyor…",
  bannerUpToDate: (version) => `Program güncel (${version})`,
};

export type { UpdateLabels };
export default DEFAULT_UPDATE_LABELS;
