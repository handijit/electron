# Changelog

All notable changes to this package are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and the package follows [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [2.10.0] - 2026-12-31

### Added

- `endFailedStart(name)` (`/main`), for the end of a program's entry: `startProgram({ … }).catch(endFailedStart(PRODUCT_NAME))`.
  The user reads in plain words what to do, a full disk is said as such; the error goes to the main log and to stderr;
  the program ends with 1. It takes the place of the lines every program wrote itself, which showed the error as it was.

### Fixed

- A quiet start (`--handijit-quiet`) that failed opened an error box of the system over the work of the person at the
  computer. It is written to stderr, whoever asks for the box.

## [2.9.0] - 2026-12-28

### Added

- `--handijit-quiet` (`QUIET_SWITCH`): `startApp` opens every window of the process fully transparent and without the
  focus, lets clicks through, keeps out of the Dock (macOS) and draws on as if in front. For a packaged program, whose
  fuses close qa's `-r` road. It holds in a production build too and changes nothing else; without it a start is as
  before.
- `npm run test:quiet` proves it in the real Electron.

### Changed

- A program starts in the light theme until its user picks another (it followed the operating system). A choice kept in
  `theme.json` stays as it is.
- `handijit-desktop smoke` starts the program with it, so the smoke test no longer opens a window over the work of the
  person at the computer. A program on an earlier version ignores the switch and opens as before.

## [2.8.3] - 2026-12-28

### Added

- `context.beginEnding()`: a program calls it where its quit can no longer be called off, before the work the quit waits
  for (the last backup). Opened again meanwhile, it finishes that work whole and then starts once more by itself; the
  second launch still writes nothing.
- `context.onReopen(mayReopen)` and `Updater.mayReopen()`: who may say no to that start. `startProgramUpdater` registers
  itself, so a program that is being updated is opened by the installer alone.

### Fixed

- A program opened again while it was taking its last backup did not open at all, or drew a window of the process that was
  ending.
- A program opened again in the last moment of its end could stop with a crash (SIGTRAP), and the new one could stay
  without a window. The process that ends now waits until a launch that is calling it has its answer, takes no
  further call, and a new owner of the data folder waits until the last call to the one before it is over.

## [2.8.2] - 2026-12-28

### Added

- `claimSingleInstance()` in `/main`: makes the process the only one on its data folder. A program that writes in
  `userData` before `startApp` calls it first and returns when it answers `false`.

### Fixed

- Two launches at the same moment could both be the only instance, because Electron gave its lock to both (macOS, 18 of
  45 pairs), and opened the same data file. Now the operating system's lock on a file in the data folder says whose it
  is. It goes with the process, so after a crash the program opens again.
- A launch while the program is closing opens it once the old process has ended, instead of being lost or staying
  without a window.

## [2.8.1] - 2026-12-26

### Fixed

- `handijit-desktop release`, `publish-channel` and `rollback-channel`: an `ssh` or `scp` whose connection dies without a
  word fails in about a minute instead of hanging for ever, so the release tries the step again by itself.

## [2.8.0] - 2026-12-24

### Added

- `handijit-desktop verify` runs an e2e test again only when something it reads changed. The build, `check-deps`,
  types, lint and unit tests always run. Every skipped test is named in the output with the time and the commit it
  really passed on. After a red run only the failed tests and what the fix touches run.
- Everything runs when more than drawing changed (money, stock, records, backup, the main process, a dependency) or
  when what a test reads is not known. Tests of start, backup, license, money, stock and old data always run.
- `handijit-desktop verify --touches <test>`: after a drawing-only change, runs the named tests. The narrowing is
  written in the output and the stamp as "narrowed: …", and stays with every pass it carried over.
- `handijit-desktop release` goes on where it was cut: the signed files of the same content are used again, files
  already on the host are left, and a network step is tried again for about four minutes. Another file of the same
  name on the host is still never overwritten.

## [2.7.0] - 2026-12-24

### Changed

- Windows and Linux: the menu bar over the window (File, Edit, View…) is gone; the editing shortcuts keep working. macOS
  keeps its menu bar.

## [2.6.1] - 2026-12-23

### Fixed

- A window whose first frame the system never announced (`ready-to-show`) stayed hidden for good, and the
  program's `afterWindow` work with it. It is now shown a second after its page has loaded, and after five
  seconds at the latest: once, and never a window the user closed, minimized or hid meanwhile.
- `afterWindow` no longer depends on the `show` event alone.
- macOS: a click on the Dock with nothing on screen brings a hidden or minimized main window back, and no
  longer opens a window before `beforeWindow` has finished.

## [2.6.0] - 2026-12-23

### Added

- `handijit-desktop publish-channel [--version <v>]`: lets the installed programs see a version. It
  refuses a version the panel has not published on every platform, files on the host that are not the
  ones the channel files name, and a channel already above it.
- `handijit-desktop rollback-channel --to <v>`: writes the channel files anew from an earlier version's
  files on the host. A program already on the newer version stays there.
- `channelOf`, `compareReleases`, `channelFileText`, `stagedChannelFile` and `RELEASE_PLATFORMS` in
  `/build`.

### Fixed

- `handijit-desktop release` offered a version to every installed program with its upload, while its
  release was still a draft: the updater reads `latest*.yml`, not the panel. The channel files now wait
  in `.channel/<version>/` on the host. **A release needs `publish-channel` after the panel.**
  `planUpload` takes the `version`.

## [2.5.1] - 2026-12-22

### Fixed

- A program started on a disk without any room ended without a word: Chromium cannot write its
  single-instance lock there and answers as if another instance ran. The user is told that the disk is
  full, that the records stand and what to do.

## [2.5.0] - 2026-12-22

### Added

- `handijit-desktop verify` makes the production build and runs `check-deps` before the program's
  `npm run verify`: a library the installed program would miss stops the push in seconds, instead of the
  release after the long tests. Content already verified skips both, as before; the release still checks its own
  build.

## [2.4.1] - 2026-12-22

### Fixed

- "Kopyala" works: the app's own page may write to the clipboard (`clipboard-sanitized-write`) without a
  setting. Until now `navigator.clipboard.writeText` was refused in every program. Reading the clipboard
  stays denied.

### Security

- A permission is looked at by the frame that asks too, not only by its window: a foreign page framed in the
  app's window is refused what the app's own page may use, for requests and silent checks alike.

## [2.4.0] - 2026-12-22

### Added

- `handijitProgram.displayName` in a program's package.json: the name people see, with its Turkish
  letters ("Han Dijit Kartlı PDKS"), in Finder, the Start menu's shortcut and Windows' list of programs.
  The bundle, the executable and the data folder keep the ASCII `productName`. Without it nothing changes.

## [2.3.1] - 2026-12-22

### Fixed

- No button of the package sends the form it stands in by itself: each says its type, and lint
  (`handijit/button-has-type`, `@handijitcom/config` 1.6) refuses one that does not.

## [2.3.0] - 2026-12-22

### Added

- `startApp({ serialPort: true })` and `context.serialPort` (`SerialPortAccess`): the program's own page may
  use the one serial port its user chose, a scale's, and no other device. `ask()` lists the ports once the
  page calls `navigator.serial.requestPort()`, `choose(portId)` answers it and keeps the port on the
  computer (`serial-port.json`), `forget()` drops it. With a port kept, `requestPort()` gets it
  without a question and `getPorts()` finds it after a restart.
  `createSerialPortAccess` alone, with `installSessionGuards({ serialPort })`.

## [2.2.0] - 2026-12-22

### Added

- `createSecretStore().read(name)`: reads a secret whose loss would cost data (an encrypted data
  file's key). It answers `found`, `missing` or `unreadable`, never removes a file it cannot
  decrypt (a denied keychain prompt), and rejects with `SecretStoreUnavailableError` when the
  operating system offers no encryption. `get` and the type
  `SecretStore` are unchanged; the store it makes is a `SecretVault`. Types `SecretReading`,
  `SecretVault`.

## [2.1.1] - 2026-12-20

### Fixed

- `release-all` stops at a program with an unpushed `release:` commit (a run that stopped after
  that program's commit, at its verify or later) instead of raising its version a second time; the
  message says how to finish that release in the program (`handijit-desktop verify`, `git push`,
  `release --dry-run`, `release`). Other unpushed commits still go out with the release.

## [2.1.0] - 2026-12-20

### Added

- `handijit-desktop release-all --engine <name@version> --programs <dir,dir…> --note <text>
[--note …] [--minor] [--dry-run]`: every program of an engine in one command. Each repository
  on master, clean and pulled; the engine bound to its version exactly; the program's version
  raised (a patch, or a minor) and its CHANGELOG dated with the notes; committed, verified once
  (the stamp the pre-push hook finds), pushed with SSH keepalives; then `release --dry-run` and
  `release` (the files uploaded and the drafts registered). Publishing stays a panel action, which
  also refreshes the program page's cache. A dry run binds, raises and dates in the working tree,
  runs each program's dry run and puts the tree and its packages back. It stops at the first
  program that fails.

## [2.0.0] - 2026-12-19

The license-key model (D43): a Han Dijit program has no customer sign-in, no payment and no
add-on purchase in the browser, so nothing on handijit.com sends the browser back to it. The
browser sign-in itself (`/auth`, `/auth-react`) stays: client programs (Beta Otomotiv) use it.

### Removed

- **`programScheme(slug)`** (`/build`) and the `protocols` entry `createBuilderConfig` wrote: a
  program registers no `handijit-<slug>://` scheme. `startApp`'s generic `deepLink` stays.
- **`AuthOptions.returnUrl`** and **`ReturnPageLabels.returnLink`**: the sign-in's "done" page no
  longer moves to a program's deep link.
- **`BuildTarget.webUrl`**: a program builds no sign-in page address; `license: "test" | "handijit"`
  stays and selects `@handijitcom/license`'s local or production license.
- **`UpdaterOptions.downloadPageUrl`** and **`ProgramUrls.downloadPageUrl`**: a program's page on
  handijit.com offers no download.

### Changed

- **The updater's manual way is the installer on the feed.** `UpdateInfo.installerUrl` is the
  feed's file for this computer (`<feedUrl>/<file>`: the Windows `.exe`, the macOS `.dmg`, else its
  `.zip`; only on the feed's own host). `Updater.openDownloadPage`, `UpdateClient.openDownloadPage`
  and the channel `update:open-download-page` are `openInstaller` and `update:open-installer`: the
  browser downloads that file. The `unsupported` status keeps the update it knew (`update`). The
  banner and the gate offer "Kurulum dosyasını indir" after a failed install or in a build that
  cannot install the update, only when an installer is known; otherwise they say "Yeni sürüm için
  Han Dijit'e başvurun". Labels: `downloadManually` is `downloadInstaller`, new
  `cannotSelfUpdateContact`; `notYetAvailable` no longer offers a download. The `INSTALL` and
  `SIGNATURE` messages say "Kurulum dosyasını indirip çalıştırın ya da Han Dijit'e başvurun."
- **The release's packaged smoke test waits for the license's activation screen**:
  `handijitProgram.smoke.signedOut` is `handijitProgram.smoke.activation` and
  `handijit-desktop smoke --signed-out` is `--activation`. A program names the activation screen's
  texts (its `LicenseGate`) under `smoke.activation`.

## [1.14.1] - 2026-12-19

### Fixed

- **The skip message names the command's own flag**: `handijit-desktop verify` said "--verify
  forces it", which is the release's flag; it now says "--force forces it".
- **The SIGTERM test waits for the program's handler** instead of a fixed 300 ms: on a busy machine
  SIGTERM came first, the SIGKILL path went unmeasured and the 100% coverage gate failed at random.

## [1.14.0] - 2026-12-19

### Changed

- **`handijit-desktop verify` runs once per content**, as the release already did: a stamp of the
  same tree, dependencies, Node and Electron skips it, so a push retried after a network failure is
  not verified again (oto-servis 1.0.0 ran its 28-minute QA twice). `--force` runs it anyway.

### Added

- **ssh keepalives for the push.** `git push` opens its connection before the pre-push hook and
  leaves it idle while the verify runs; GitHub closed it after a green 28-minute verify and the push
  failed. `verify` sets `core.sshCommand` (`ServerAliveInterval=30`, `ServerAliveCountMax=20`) in
  the repository's local git config when `origin` is an ssh address and no value is set; an
  owner's value and https remotes are left alone.

## [1.13.0] - 2026-12-19

### Added

- **The program runs in Turkish (`locale`, default `tr-TR`).** `startApp` sets Chromium's language
  before `ready`, so a date field reads "gg.aa.yyyy" and `navigator.language`/`Intl` are Turkish on a
  Mac or PC set to English too (oto-servis QA showed "mm/dd/yyyy"). Measured on macOS with an
  English user (`-AppleLanguages (en-US)`): without the switch "mm/dd/yyyy", with it "gg.aa.yyyy".

## [1.12.1] - 2026-12-18

### Fixed

- **The smoke test removed a program's copy while it was still running** (oto-servis O4: the
  program quit at "Araç kabul fişini yazdır"). `stop` only sent a kill and the copy was removed
  a second later; a program still running from it (or started from that path) crashed at its next
  helper process (Electron's CHECK on the helper path, the print preview's frame). `launch().stop`
  now sends SIGTERM, waits for the exit, sends SIGKILL after 5 s and says whether the program is
  gone; the copy and the data folder are removed only after it, and a program that will not quit
  fails the smoke test with its copy kept.

## [1.12.0] - 2026-12-18

Back to the program from handijit.com (owner, 18 Dec 2026, S3).

### Added

- `programScheme(slug)` (`/build`): the program's own URL scheme, `handijit-<slug>`.
- `createBuilderConfig` registers it with the operating system (`protocols`), so a finished page
  on handijit.com (sign-in, payment, transfer, add-on) can send the browser to
  `handijit-<slug>://…`. `startApp`'s `deepLink` already focuses the window and hands the link over
  (`open-url` on macOS, `second-instance` on Windows).
- `AuthOptions.returnUrl`: the sign-in's "done" page moves the browser to the program's deep link
  (a meta refresh; the page runs no script) and keeps a "Programa dön" link as the fallback
  (`ReturnPageLabels.returnLink`). Only a `handijit-…://` URL is used.

## [1.11.0] - 2026-12-17

The release verified the same content the pre-push hook had just verified (~25 minutes for a
program with its QA e2e). The full verification now runs once per content (owner, 2026-12-17).

### Added

- **`handijit-desktop verify`**: the pre-push hook's command. Runs `npm run verify`; a pass on a
  clean tree that did not change while it ran is stamped in the machine-wide cache
  (`~/Library/Caches/handijit/verified/<name>/<key>`), keyed by HEAD's tree hash, the installed
  dependencies, Node, Electron and the machine, so every clone of the same content matches.
- **`handijit-desktop release --verify`**: runs the program's verify even when it is stamped.

### Changed

- **`handijit-desktop release`** skips `npm run verify` when the tree is clean and its key is
  stamped, and prints the stamp's time and commit. The production build, `check-deps`, signing,
  the fuses and the packaged smoke test always run.

## [1.10.0] - 2026-12-17

A production program showed no window at start, only the macOS keychain prompt: its start awaited
the secret store before the window, and the smoke test of the packaged program reached the user's
real login keychain.

### Added

- **`startApp`'s `afterWindow`**: runs once the main window is on screen, not awaited; the place of
  the secret store and the session's restore. A failure is logged.
- **`MOCK_KEYCHAIN_SWITCH`** (`use-mock-keychain`): with it `createSecretStore` keeps secrets in the
  process's memory and never calls `safeStorage`.
- **`handijitProgram.smoke.signedOut`** and **`handijit-desktop smoke --signed-out`**: a production
  build's first screen on a fresh computer (the sign-in). The release's packaged smoke test uses it.

### Fixed

- **`handijit-desktop smoke`** (and the release's packaged smoke test) never touches the user's key
  store or data: `--use-mock-keychain`, `--password-store=basic` and a temporary `--user-data-dir`,
  which a production build honours, beside `--handijit-app-data`.

## [1.9.0] - 2026-12-16

The release is now the one place a private program is verified end to end: its CI no longer runs
on GitHub's macOS and Windows runners (the owner's decision, 2026-12-16).

### Changed

- **`handijit-desktop release`** (a dry run included) runs the program's own `npm run verify`
  (lint, architecture, types, unit tests, QA gates) before it builds, `check-deps` after the
  production build and the packaged program's smoke test for this Mac's architecture after the
  fuses. A program without a `verify` script is not released.

## [1.8.0] - 2026-12-15

A program can no longer ship without a module its main side loads (the reference's Windows crash:
`@handijitcom/print` loads its peer `@handijitcom/barcode`, which npm installed but
electron-builder does not package unless the program depends on it).

### Added

- **`handijit-desktop check-deps`**: after the build, follows the module graph of `out/main` as
  Node resolves it (into the house packages, which peer on each other) and fails, naming each
  package and who loads it, when one is not in the program's production dependencies.

### Changed

- **`handijit-desktop smoke --app`** runs a copy of the packaged program outside the project: from
  inside, Node's resolution climbed into the project's `node_modules` and found a module the
  package lacks, so a broken package passed on macOS and died only when installed on Windows.
  `install-test` smokes the installed program where it is.
- The smoke test bounds each ask for the page (2 s): a program whose start failed holds its main
  process in a modal error box, which accepted the connection and never answered.

## [1.7.0] - 2026-12-15

A printout's preview with its own styles (oto-servis pilot). Additive.

### Added

- **`hd-doc://preview/<token>`**: `startApp`'s context `previewDocument(html)` keeps a document and
  answers its one-time address (opened once, within a minute); main serves it with the
  document's own policy `DOCUMENT_POLICY` (`default-src 'none'; style-src 'unsafe-inline'`,
  images and fonts from `data:` and the scheme, `script-src 'none'`, no `<base>`, no form,
  `no-store`). `startApp({ documentPreviews: true })` adds `hd-doc:` to the window's
  `frame-src`. A `srcdoc` frame inherits the window's `style-src 'self'`, so a printout's
  inline styles were refused there. `registerAppScheme` declares both schemes in its one call.
  `createDocumentPreviews`, `registerDocumentProtocol` (`/main`); `DOCUMENT_SCHEME`,
  `DOCUMENT_HOST`, `DOCUMENT_POLICY` (shared).

## [1.6.2] - 2026-12-15

### Changed

- The peer `@handijitcom/ui` is `^3.0.0 || ^4.0.0`: a program on ui 4.0 (the status roles)
  installs without a peer conflict. No code change; the update UI uses no retired tone.

## [1.6.1] - 2026-12-15

### Fixed

- `handijit-desktop install-test`: a fresh Windows runner, which has no per-user uninstall key
  yet, reads as "not installed" instead of failing the test (PowerShell's `PathNotFound`).

## [1.6.0] - 2026-12-15

### Added

- **`/build` entry** (Node only) and the **`handijit-desktop` command**: one copy of a Han Dijit
  program's build, release and packaged tests, moved here from the programs (FAZ5 P8):
  `createBuilderConfig`, `resolveBuildTarget`, `readProgram`, `programUrls`, `updatePolicyUrl`,
  `ELECTRON_FUSES`, the release plan (`checkVersion`, `releaseFiles`, `parseChannelFile`,
  `planUpload`, `releaseRecords`, `crossCheckChannelFiles`), and the commands `release`, `smoke`,
  `install-test` and `check-fuses`.
- `/update`: `startProgramUpdater({ slug, apiBaseUrl, engine, context })`.
- `/main`: `applyTestDataSwitch(enabled)`; shared `TEST_DATA_SWITCH`.

## [1.5.0] - 2026-12-13

### Added

- **`createTray({ icon, tooltip?, items?, onOpen?, openLabel?, onQuit?, quitLabel? })`** in
  `/main`: the program's icon in the system tray, with the program's items between "Aç" and
  "Çıkış", a click on the icon showing the window, and `setItems`, `setTooltip`,
  `isDestroyed` and `dispose`: the tray `@handijitcom/app-kit/main`'s `bindSchedulerTray` takes.
  Types `AppTray`, `TrayMenuItem`, `TrayOptions`.

## [1.4.0] - 2026-12-13

### Changed

- Channel names accept one dot in the area (`module.record:action`, e.g. `party.account:list`), the
  record channel form of ORTAK §10 that `@handijitcom/engine-kit` 1.3 generates.

## [1.3.0] - 2026-12-05

### Added

- `UpdateBanner` (`/update-ui`): the update notice of every screen, a card in a corner of the window that
  never blocks the program. "Yeni sürüm (x.y.z) hazır" with "Güncelle" and an optional release notes link
  (`releaseNotesUrl`), the download's progress, "Yeniden başlat ve kur" once downloaded and the failure with a
  retry; "Sonra" hides it until there is something new. `checkRequest` runs a check the user asked for (a menu
  item) and answers checking, up to date (`upToDateMs`) or why the build cannot update itself. `placement` and
  `inset` move it; it draws nothing while an update is required (`UpdateGate` covers the window).
- `createUpdater({ beforeInstall, beforeInstallTimeoutMs })`: a hook that runs before the program quits to
  install a downloaded update (save settings, a draft), waited for at most 5 seconds by default; a failing or
  hanging hook is logged and the install goes on.
- `UpdateLabels`: the banner's texts (`bannerAvailable`, `bannerUpdate`, `bannerInstall`, `releaseNotes`, …).

## [1.2.0] - 2026-12-05

### Added

- Window state: `startApp({ windowState })` and `createWindowState({ defaultSize, store, debounceMs, onError })`
  save a window's normal bounds and maximized state as it changes (debounced) and when it closes, and open the
  next window there on a display that is still attached (centred, and shrunk to the display, otherwise). The
  state lives in `window-state.json` or in the app's own store.
- `withWhitePaper(webContents, run)`: runs a print with the window's base colour white and puts the theme's
  colour back, so a dark theme does not print dark page margins.
- `contentSecurityPolicy.styleHashes` (`buildContentSecurityPolicy`, `startApp`): hashes of the inline
  `<style>` elements that may apply, without `'unsafe-inline'`.
- Settings stores: `store.flush()`, and `quitFlushTimeoutMs` (default 3000, `0` off): a quit waits for the
  writes still running, so a state saved while a window closes reaches the disk. Temporary files of a run that
  was killed mid-write are removed when the store opens.

### Fixed

- `context.showWindow()` also brings a hidden macOS app (Cmd+H) and a hidden window to the front, and takes
  the focus from the program in front on macOS, as its description promised; second launches and deep links
  use it.
- `printSilently` prints on white paper in a dark theme (see `withWhitePaper`).

## [1.1.0] - 2026-11-30

### Added

- `contentSecurityPolicy.frameSrc` (`buildContentSecurityPolicy`, `startApp`): the documents the app may frame;
  default none (`frame-src 'none'`).
- `documentPolicies` (`registerAppProtocol`, `startApp`): files of the renderer build served with their own
  Content-Security-Policy, such as a frame for untrusted HTML with inline styles and no scripts. A missing file
  is a 404, never `index.html`.

## [1.0.0] - 2026-11-27

First release. Ports `@handijit/electron` 1.1.1, `@handijit/auth` 1.0.2 and
`@handijit/electron-update` 1.0.1 into one package with nine entries (`.`, `./main`,
`./preload`, `./renderer`, `./auth`, `./auth-react`, `./update`, `./update-react`,
`./update-ui`) and `./styles.css`, as ES modules and CommonJS.

### Added

- `listPrinters(webContents)` and `printSilently(webContents, { deviceName, pageSize, margins, … })`
  in `./main`: silent printing for label and receipt printers. The printer must exist by name;
  expected failures resolve as `{ ok: false, reason }`.
- `./auth`: options for every part of the server (`authorizeUrl`, `tokenEndpoint`,
  `refreshEndpoint`, `revokeEndpoint`, `clientId`, `scope`, `authorizeParams`,
  `buildTokenRequest`, `buildRevokeRequest`, `parseTokenResponse`, `isAccountAllowed`), with
  OAuth 2.0 defaults; `auth.fetch` (restricted to `apiOrigins`) and `auth.getAccessToken()`;
  the `ACCESS_DENIED` code for a declined consent (`error=` on the callback); replaceable texts
  of the return pages (`returnPage`).
- `./update`: the policy endpoint is an option (`policy: { url, parse?, fetch?, timeoutMs? }`),
  `errorMessages` replaces the state's messages.

### Changed (from the `@handijit/*` packages)

- Renamed to `@handijitcom/electron`; the auth and update packages are entries of it. Entries
  reach each other by the published name.
- `./auth` no longer knows any server: no default URL, no `product`, no `@handijit/core` API
  client (`auth.client` is replaced by `auth.fetch`). `AuthUser.id` is a string, `name` and
  `email` may be `null`; `NOT_A_CUSTOMER` is `ACCOUNT_NOT_ALLOWED`. The return pages carry no
  brand and serve `/done`.
- `./update` no longer has download, feed or policy defaults: `feedUrl` and `downloadPageUrl`
  are required, and without `policy` no version is ever required.
- The PKCE and version helpers come from `@handijitcom/api-client` (`/pkce`, `/version`), the
  successor of `@handijit/core`: an optional peer (`^1.0.0`) that `./auth` and `./update` need;
  the other entries do not load it. Its `codeChallengeOf` is asynchronous (WebCrypto) and its
  `evaluateUpdatePolicy` checks every version before comparing; neither changes what `./auth`
  or `./update` do.
- `react >=18` is tested: the page tests run on React 19 and on React 18.
- Tooling: ESLint, Prettier, the TypeScript base and the Vitest preset come from
  `@handijitcom/config` 1.0.0, with its type-aware promise rules on the source and the tests.
  CI verifies every pull request and every push to a branch other than `master` on Node 24 and
  26, with the tarball smoke test.
- `./update-ui` is drawn with `@handijitcom/ui` 3 and its tokens (`--hd-info-fg` replaces the
  removed `--hd-success-fg`).

### Fixed

- `externalHosts` matched case-sensitively, so `Example.com` never matched a link (URL parsing
  lowercases the host).
- A corrupt settings file that could not be renamed aside (permissions, a read-only folder)
  stopped the app from starting; the defaults are now used and `onCorrupt` receives `null`.

### Removed

- The real-Electron smoke tests and screenshot scripts of the old packages: this package has
  unit tests only.

[Unreleased]: https://github.com/handijit/electron/compare/v1.3.0...HEAD
[1.3.0]: https://github.com/handijit/electron/compare/v1.2.0...v1.3.0
[1.2.0]: https://github.com/handijit/electron/compare/v1.1.0...v1.2.0
[1.1.0]: https://github.com/handijit/electron/compare/v1.0.0...v1.1.0
[1.0.0]: https://github.com/handijit/electron/releases/tag/v1.0.0
