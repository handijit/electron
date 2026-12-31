# @handijitcom/electron

The part of an Electron desktop program that must not differ between programs, in one
dependency-free package: a secure window, the `app://` protocol with a strict
Content-Security-Policy, a typed and validated IPC contract, the single-instance lock, settings
and secret stores, a redacting logger, the theme bridge, silent printing for label printers,
"sign in with the browser" (RFC 8252 loopback with PKCE) and an `electron-updater` state machine
with a minimum-version gate.

- **One entry per process.** Each entry imports only what its process can load; a build check
  (`scripts/verify-build.mjs`) reads the built files and fails otherwise. The page entries never
  touch `electron`, `node:*` or Zod; the preload entry requires `electron` and nothing else.
- **No runtime dependency.** `electron` and `zod` are peers; `@handijitcom/api-client` (PKCE
  and version rules), `react`, `@handijitcom/ui` and `electron-updater` are optional peers of
  the entries that use them.
- **Backend-agnostic.** The sign-in speaks OAuth 2.0 by default and every endpoint, request and
  answer is an option; the update policy is a URL you give.
- **ES modules and CommonJS**, with types for both.

## Entries

| Entry                                | Runs in | Peers it needs                                                      | What                                                                                  |
| ------------------------------------ | ------- | ------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| `@handijitcom/electron`              | any     | —                                                                   | `defineContract`, channel lists, constants, guards, types                             |
| `@handijitcom/electron/main`         | main    | `electron`, `zod`                                                   | `startApp` and every piece of it, stores, window state, logger, theme, printing, tray |
| `@handijitcom/electron/preload`      | preload | `electron`                                                          | `exposeBridge`, `withUpdateChannels`, `UPDATE_CHANNELS`, `AUTH_CHANNELS`              |
| `@handijitcom/electron/renderer`     | page    | —                                                                   | `createClient`, `log`, theme, `updateClient`, `getAuthStore`                          |
| `@handijitcom/electron/auth`         | main    | `electron`, `zod`, `@handijitcom/api-client`                        | `createAuth`, `authContract`                                                          |
| `@handijitcom/electron/auth-react`   | page    | `react`                                                             | `useAuth`                                                                             |
| `@handijitcom/electron/update`       | main    | `electron`, `zod`, `@handijitcom/api-client` (+ `electron-updater`) | `createUpdater`, `registerUpdateIpc`, `updateContract`                                |
| `@handijitcom/electron/update-react` | page    | `react`                                                             | `useUpdate`                                                                           |
| `@handijitcom/electron/update-ui`    | page    | `react`, `@handijitcom/ui`                                          | `UpdateBanner`, `UpdateButton`, `UpdateGate` (+ `@handijitcom/electron/styles.css`)   |
| `@handijitcom/electron/build`        | Node    | —                                                                   | `createBuilderConfig`, `resolveBuildTarget`, release plan, `handijit-desktop` command |

Peer ranges: `electron >=43.0.0 <46.0.0`, `zod ^4`, `@handijitcom/api-client ^1`,
`electron-updater ^6.8`, `react >=18` (tested on 18 and 19), `@handijitcom/ui ^3`.
`@handijitcom/api-client` is optional for npm, but `/auth` and `/update` import its `/pkce` and
`/version` entries: install it when you use either. The updater never imports
`electron-updater`: you pass its `autoUpdater` in. Node 24 or newer for the tooling.

```sh
npm install @handijitcom/electron zod
npm install --save-dev electron
npm install @handijitcom/api-client               # for /auth and /update
npm install electron-updater                       # for /update
npm install react react-dom @handijitcom/ui        # for /auth-react, /update-react, /update-ui
```

## Quick start

### 1. The contract (shared)

```ts
// src/shared/contract.ts
import { defineContract } from "@handijitcom/electron";
import { z } from "zod";

export const contract = defineContract({
  invoke: {
    "notes:list": {
      output: z.array(z.object({ id: z.number(), title: z.string() })),
    },
    "notes:rename": {
      input: z.object({ id: z.number(), title: z.string().min(1) }),
    },
  },
  events: { "sync:finished": z.object({ count: z.number() }) },
});
export type AppContract = typeof contract;
```

Channel names are `area:action` in kebab-case; the area may be `module.record` with one dot
(the record channels of `@handijitcom/engine-kit`, e.g. `party.account:list`). `defineContract` throws at start-up on a
malformed name, on a name used both as a request and as an event, and on the reserved `core-`
area.

### 2. main

```ts
// src/main/index.ts
import { join } from "node:path";
import { THEME_BOOT_SCRIPT_HASH } from "@handijitcom/ui/design";
import { startApp } from "@handijitcom/electron/main";
import { app } from "electron";
import { contract } from "../shared/contract";

// No top-level `await`: Electron emits `ready` only after an ES module main has finished
// evaluating, so awaiting the start-up here would wait forever.
startApp({
  contract,
  handlers: ({ emitter, logger }) => ({
    "notes:list": () => database.listNotes(),
    "notes:rename": async ({ id, title }) => {
      await database.renameNote(id, title);
      logger.info("Renamed a note", { id });
      emitter.broadcast("sync:finished", { count: 1 });
    },
  }),
  rendererRoot: join(import.meta.dirname, "../renderer"),
  window: {
    preload: join(import.meta.dirname, "../preload/index.cjs"),
    themeBackground: { light: "#ffffff", dark: "#0b0d12" },
  },
  contentSecurityPolicy: {
    connectSrc: ["https://api.example.com"],
    scriptHashes: [THEME_BOOT_SCRIPT_HASH],
  },
  externalHosts: ["example.com"],
}).catch((error: unknown) => {
  console.error("The program could not start", error);
  app.exit(1);
});
```

`startApp` starts in the one safe order: single-instance lock → `app://` scheme → logger and
uncaught-error capture → `ready` → protocol handler, permission guards, theme, IPC handlers →
`beforeWindow` → window → `afterWindow` once the window is on screen (1.10). Every piece is
exported on its own as well.

A program that writes in `userData` before `startApp` calls `claimSingleInstance()` first, right after the
folder is set, and returns when it answers `false`: another instance has the folder and comes to the front,
this process wrote nothing and is quitting. Two launches at the same moment never share a data folder:
whose it is, the operating system's lock on `instance.lock` says, which goes with the process, so a
crash leaves nothing that holds the next launch back.

Where the program's quit can no longer be called off, and before the work it waits for (the last backup), call
`context.beginEnding()` (2.8.3). A user who opens the program again meanwhile gets it back once that work is done: the
process ends whole, then starts once more by itself. `startProgramUpdater` keeps that from happening beside an installer; an
updater of your own says so with `context.onReopen(() => boolean)`.

The secret store (and the session's restore, which reads it) belongs in `afterWindow`, never in
`beforeWindow`: on macOS a build the keychain does not know yet asks the user for its item, and an
awaited prompt before the window leaves the user with nothing on screen. `afterWindow` is not
awaited by `startApp`; the window shows the program's own waiting state meanwhile, and a failure
is logged. The window shows itself on its first frame, or, should the system never announce one, a
second after the page has loaded and after five seconds at the latest. Started with `--use-mock-keychain` (`MOCK_KEYCHAIN_SWITCH`), `createSecretStore`
keeps secrets in the process's memory and never calls `safeStorage`.

`store.get` suits a secret the user can get again by signing in: it answers `null` for whatever it
cannot read and drops a file it cannot decrypt. A secret whose loss would cost data (an encrypted
data file's key) is read with `store.read`: it answers `found`, `missing` or `unreadable`, keeps the
file, and rejects with `SecretStoreUnavailableError` when the system offers no encryption. The store
is the `vault` that `resolveDataKey` of `@handijitcom/data/node` takes.

`context.showWindow()` brings the main window to the front from anywhere: a hidden app (Cmd+H on
macOS: `app.show()`), a minimized or hidden window, another program in front (`app.focus({ steal:
true })` on macOS), or no window at all (a new one opens). `startApp` calls it for a second launch
and a deep link; call it for a notification click or a global shortcut too.

### Window state

```ts
startApp({
  // …
  window: { preload, width: 1280, height: 820, minWidth: 960, minHeight: 600 },
  windowState: {}, // window-state.json in userData
});
```

Every main window then opens where the last one was: its normal bounds and maximized state are
saved while it moves or resizes (debounced, `debounceMs`, default 500) and when it closes, and
restored on the displays attached now. A window whose title bar would be off every display (an
unplugged monitor) opens centred, and one larger than its display is shrunk to it. The first
window gets `window.width` × `window.height` (or `defaultSize`). Keep the state in your own
settings instead with `store: { get, set }`; it is read after `beforeWindow`, so it may use a
store opened there:

```ts
windowState: {
  store: {
    get: () => settings.get().window, // validated; anything else is ignored
    set: (window) => settings.set({ window }),
  },
},
```

`createWindowState(options)` (after `ready`) gives the same as `{ bounds(), track(window) }` for
any other window.

### A framed document with its own policy

The app's policy keeps `style-src 'self'` and `frame-src 'none'`, and an `about:srcdoc` frame inherits it,
so untrusted HTML with inline styles (an e-mail) cannot be shown styled that way. Ship a document in the
renderer build instead, give it its own policy and allow framing exactly that one path:

```ts
startApp({
  // …
  contentSecurityPolicy: {
    scriptHashes: [THEME_BOOT_SCRIPT_HASH],
    frameSrc: ["app://bundle/mail-frame.html"],
  },
  documentPolicies: {
    "/mail-frame.html":
      "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; form-action 'none'; base-uri 'none'",
  },
});
```

The renderer loads `app://bundle/mail-frame.html` in a sandboxed frame (`allow-same-origin`, no
`allow-scripts`) and writes the sanitized HTML into it: the frame's own policy, not the app's,
applies to it, and still no script runs. Only an existing file matches a `documentPolicies` path; a
missing one is a 404, never the app's `index.html`.

### A printout's preview (1.7)

A printout carries its own inline styles, which the app's `style-src 'self'` refuses in a `srcdoc`
frame. With `startApp({ documentPreviews: true })` main keeps the document and answers a one-time
address, served with the document's own policy (`DOCUMENT_POLICY`: its inline styles, `data:`
images and fonts, no script, no request):

```ts
// a handler in main
const url = context.previewDocument(html); // "hd-doc://preview/<token>", opened once, within a minute
```

The renderer frames it sandboxed without `allow-scripts`: `<iframe sandbox="" src={url} />`.

### Known inline styles

A `<style>` element the app cannot avoid (one a library injects with fixed text) is allowed by its
hash, as `scriptHashes` allows an inline script, so `style-src` never needs `'unsafe-inline'`:

```ts
contentSecurityPolicy: {
  scriptHashes: [THEME_BOOT_SCRIPT_HASH],
  styleHashes: ["sha256-<base64 of the element's text>"],
},
```

A hash covers a `<style>` element, not a `style=""` attribute. Development drops the hashes, since
the dev server's policy allows inline styles anyway. Untrusted HTML with arbitrary inline styles
belongs in a framed document with its own policy (above), not in hashes.

### 3. preload

```ts
// src/preload/index.ts
import { exposeBridge, type ChannelMap } from "@handijitcom/electron/preload";
import type { AppContract } from "../shared/contract";

// A plain channel map keeps Zod out of the sandboxed preload bundle; the compiler rejects a
// map that is not exactly the contract's channels.
const channels: ChannelMap<AppContract> = {
  invoke: { "notes:list": true, "notes:rename": true },
  events: { "sync:finished": true },
};
exposeBridge(channels);
```

### 4. renderer

```ts
// src/renderer/main.ts
import {
  createClient,
  forwardErrors,
  syncTheme,
} from "@handijitcom/electron/renderer";
import type { AppContract } from "../shared/contract";

forwardErrors(); // uncaught errors of this window go to the main log
syncTheme(); // keeps <html data-theme> equal to what main resolved

export const desktop = createClient<AppContract>();
const notes = await desktop.invoke("notes:list");
await desktop.invoke("notes:rename", { id: 1, title: "Inbox" });
desktop.on("sync:finished", ({ count }) => console.info(count));
```

The renderer imports the contract as a type only, so no schema reaches the page bundle. In
development `startApp` loads `process.env.ELECTRON_RENDERER_URL` instead of `app://bundle/`,
only when the app is not packaged and the URL is a loopback address.

### A serial port (2.3)

`startApp({ serialPort: true })` lets the program's own page read one serial device, a scale, with the
Web Serial API (`@handijitcom/devices/browser`). The user chooses the port in the settings; the program
shows the list itself:

1. The page calls main's `context.serialPort.ask()` over a channel of its own and, in the same click,
   `navigator.serial.requestPort()`. `ask` resolves with the ports in sight.
2. The user picks one; main's `choose(portId)` keeps it in `serial-port.json` of `userData` and the page's
   request resolves with it. `choose(null)` gives up: the request fails with `NotFoundError`.

From then on `requestPort()` (from a click) gets the kept port without a question, and `getPorts()`
finds an adapter with a serial number of its own after a restart, without a click. `forget()` drops
it. Any other device, page or port is refused.

## Silent printing

```ts
import { listPrinters, printSilently } from "@handijitcom/electron/main";

const printers = await listPrinters(labelWindow.webContents); // [{ name, displayName, … }]
const result = await printSilently(labelWindow.webContents, {
  deviceName: "Zebra_ZD421",
  pageSize: { width: 100_000, height: 50_000 }, // microns: a 100 × 50 mm label
  margins: { marginType: "none" },
});
if (!result.ok)
  logger.warn("Label not printed", {
    reason: result.reason,
    detail: result.detail,
  });
```

`printSilently` calls `webContents.print({ silent: true, … })` only when a printer of exactly
that name is installed, so a renamed or unplugged label printer is reported
(`printer-not-found`) instead of Electron printing on the default printer. Expected failures
(`printer-not-found`, `destroyed`, `cancelled`, `failed`) resolve as `{ ok: false, reason,
detail }`; only a programming error (an empty `deviceName`, `copies` below 1) throws.
`printBackground` defaults to `true`, since labels draw boxes and bars with backgrounds.

Paper is white whatever the theme: with `printBackground` Chromium fills the page margins with
the window's base colour, which is dark in a dark theme. `printSilently` sets the base white for
the job and puts the theme's colour back afterwards (a colour the theme set meanwhile is kept);
the page's own backgrounds still print. Wrap your other prints the same way:

```ts
import { withWhitePaper } from "@handijitcom/electron/main";

const pdf = await withWhitePaper(webContents, () =>
  webContents.printToPDF({ printBackground: true })
);
```

## The tray

The program stays open in the system tray while its window is closed (REFERANS rule 9).
`createTray` puts its icon there once the app is ready: the program's items between "Aç"
(`onOpen`, also a click on the icon on Windows and Linux) and "Çıkış" (`onQuit`), and a tooltip.
`@handijitcom/app-kit/main`'s `bindSchedulerTray` writes its jobs into it.

```ts
import { createTray } from "@handijitcom/electron/main";

const tray = createTray({
  icon: join(resources, "trayTemplate.png"),
  tooltip: "Han Dijit Oto Servis",
  onOpen: showWindow,
  onQuit: () => app.quit(),
});
bindSchedulerTray({ scheduler, tray, programName });
// tray.setItems(items), tray.setTooltip(text), tray.isDestroyed(), tray.dispose()
```

## A program's build, release and tests (`/build`, `handijit-desktop`)

Every Han Dijit program builds, tests and releases the same way, so the code lives here once
instead of in each program. The program's identity is its package.json: `name` is the
slug (`oto-servis`), `productName` the ASCII name of the bundle and the data folder,
`handijitProgram.displayName` (2.4, default `productName`) the name people see, with its Turkish
letters, `handijitProgram.smoke` what the first screen shows: `expect` (a local build), `dismiss` (buttons pressed on the way) and, 2.0,
`activation` (a production build's first screen on a fresh computer: the license's activation).

```js
// electron-builder.config.mjs
import { createBuilderConfig } from "@handijitcom/electron/build";
import pkg from "./package.json" with { type: "json" };

export default createBuilderConfig({
  pkg,
  env: process.env,
  platform: process.platform,
});
```

```ts
// electron.vite.config.ts: the target reaches main only
import { resolveBuildTarget } from "@handijitcom/electron/build";
// main: { define: { __BUILD_TARGET__: JSON.stringify(resolveBuildTarget(process.env)) } }
```

- `createBuilderConfig`: `<slug>-<version>-<os>-<arch>.<ext>` artifacts, the fuses of
  ELECTRON_APP section 12, the program logo files `build/identity/<slug>.icns|.ico`, macOS
  dmg and zip (arm64, x64; Developer ID and notarization with `DESKTOP_MAC_SIGN=1`, ad-hoc
  otherwise), Windows x64 NSIS per user and unsigned (AGENT_GUIDE §5), data kept on uninstall
  (backups stay on the user's computer, program-docs ORTAK.md §12), the generic feed
  `https://indir.handijit.com/<slug>/`.
- `resolveBuildTarget(env)`: `{ name, apiBaseUrl, license, testHooks }`, `local` (`license:
"test"`, a local licence, test hooks) unless `HANDIJIT_TARGET=production` (`license:
"handijit"`, the license key over https, no test hook).
- `programUrls(slug)`, `updatePolicyUrl(apiBaseUrl, slug)`; `/update`'s
  `startProgramUpdater({ slug, apiBaseUrl, engine, context })` wires the updater with them.
- `/main`'s `applyTestDataSwitch(target.testHooks)`: a local build keeps its data under
  `--handijit-app-data=<folder>` (the smoke and e2e tests).
- `--handijit-quiet` (`QUIET_SWITCH`, 2.9): `startApp` opens every window of the process, also one another package
  creates, fully transparent and without the focus; clicks pass through it, it draws on, and macOS shows no Dock icon. In
  any build; a window has to be created with `show: false`, or macOS brings the program forward for it. License, data and security stay those of an ordinary start. An error box of the system goes to stderr. The smoke test always gives it.
- `/main`'s `endFailedStart(PRODUCT_NAME)` (2.10) ends a start that failed, the entry's last line:
  `startProgram({ … }).catch(endFailedStart(PRODUCT_NAME))`. The user reads what to do, never the error; the reason is in the
  main log and on stderr.

The command, from the program's folder:

| Command                                                                                                      | What                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `handijit-desktop release [--dry-run] [--verify]`                                                            | The local release on the owner's Mac: version and CHANGELOG, the program's `npm run verify` (1.9) unless this content already passed it (1.11: a stamp of `handijit-desktop verify`; `--verify` forces it), production build, `check-deps`, signed and notarized macOS, unsigned Windows, fuses, smoke test of the packaged program (1.9), checksums, upload in the safe order, draft records; the channel files wait on the host (2.6): no installed program sees the version before `publish-channel`. 2.8: a release that was cut goes on when the command is run again: signed files of the same content and files already on the host are kept                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `handijit-desktop publish-channel [--version <v>]`                                                           | 2.6: the last step of a release, after the gate and the panel. The installed programs read what to install from `latest*.yml` alone; this puts the waiting ones in place. Refused: a version the panel has not published on every platform, files on the host other than the ones named, a channel already above it                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `handijit-desktop rollback-channel --to <v>`                                                                 | 2.6: `latest*.yml` written anew from an earlier version's files on the host; a program already on the newer version stays there. Withdraw that version in the panel                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `handijit-desktop release-all --engine <name@version> --programs <dirs> --note <text> [--minor] [--dry-run]` | Every program of an engine in one command (program-docs README "İş sırası"): each repository on master and clean (an unpushed `release:` commit stops it: that release is finished in the program), the engine bound exactly, the version raised (a patch, or `--minor`) and its CHANGELOG dated with the notes, committed, verified once, pushed, then `release --dry-run` and `release` (drafts); publishing stays in the panel. `--dry-run`: each program's dry run, then the tree and its packages put back                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `handijit-desktop verify [--force] [--touches <test> …]`                                                     | The pre-push hook's command (1.11): the production build and `check-deps` (2.5: a missing dependency stops it in seconds, before the long tests), then `npm run verify`, once per content (1.14): a pass on a clean tree is stamped in this computer's cache (`~/Library/Caches/handijit/verified/<name>/<key>`; `%LOCALAPPDATA%`, `$XDG_CACHE_HOME` elsewhere) and the same content is not verified again, so a push retried after a network failure is not re-verified (`--force` runs it anyway). The key is HEAD's tree hash, the installed dependencies, Node and Electron, so the same content in any clone matches. A dirty tree is verified but never stamped or trusted. A repository whose `origin` is ssh gets `core.sshCommand` with keepalives in its local git config (1.14), once and never over the owner's value: `git push` holds the connection idle while the hook runs and GitHub dropped it during a 30-minute verify. 2.8: in a program whose `verify` ends with `npm run test:e2e`, an e2e test runs again only when something it reads changed; the short steps always run, each skipped test is named with the commit it passed on, and everything runs when more than drawing changed or in doubt. `--touches` names the tests of a drawing-only change, written as "narrowed: …" in the output and the stamp |
| `handijit-desktop smoke [--app <executable>] [--activation]`                                                 | Starts the built `out/` (or a packaged program) with a temporary data folder (1.8: a packaged program from a copy outside the project; 1.10: also `--user-data-dir`, which a production build honours) unseen and without the focus (2.9: `--handijit-quiet`), and the key store mocked (`--use-mock-keychain`, `--password-store=basic`: the user's keychain is never read or written), then reads the first screen over CDP: the expected texts (`--activation`: `smoke.activation`, the release's production build), no Node in the page, the bridge `invoke`/`on` only                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `handijit-desktop install-test <A.exe> <B.exe>`                                                              | On a Windows machine: silent install, smoke, the higher version installed over it as the updater does (`/S --updated`), smoke again                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `handijit-desktop check-fuses <app or exe>…`                                                                 | Reads the packaged fuses back and fails on any difference                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `handijit-desktop check-deps`                                                                                | After the build: every package `out/main` loads (the module graph, into the house packages) is in the production dependencies, so electron-builder packages it (1.8)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |

The full verification runs once per content (AGENT_GUIDE section 4): the pre-push hook runs
`handijit-desktop verify`; a later push or the release of the same content skips it. The build, `check-deps`,
signing, the fuses and the packaged smoke test measure the package and always run.

Release secrets come from the environment only (`DESKTOP_MAC_SIGN`, `APPLE_API_KEY`,
`APPLE_API_KEY_ID`, `APPLE_API_ISSUER`, `CSC_NAME`, `RELEASE_API_TOKEN`, `RELEASE_SSH_HOST`) and
are never written or printed.

## Sign in with the browser (`/auth`)

The program never asks for a password: it opens the authorization page in the system browser,
listens on `127.0.0.1` at a port the operating system picks, receives the code (RFC 8252 with
PKCE S256; verifier, challenge and `state` come from `@handijitcom/api-client/pkce`), exchanges
it, keeps the refresh token in the operating system's secret store (`safeStorage`) and gives the
rest of main an authenticated `fetch`. Tokens never leave main: neither the contract nor the
state has a field for one.

```ts
// src/shared/contract.ts
import { authContract } from "@handijitcom/electron/auth";
export const contract = defineContract({
  invoke: { ...authContract.invoke, ...appInvoke },
  events: { ...authContract.events, ...appEvents },
});

// src/main/index.ts
import { createAuth } from "@handijitcom/electron/auth";

export const auth = createAuth({
  authorizeUrl: "https://id.example.com/oauth/authorize",
  tokenEndpoint: "https://id.example.com/oauth/token",
  revokeEndpoint: "https://id.example.com/oauth/revoke", // optional
  clientId: "notes-desktop",
  scope: "openid profile email offline_access",
  apiOrigins: ["https://api.example.com"], // where auth.fetch may send the token
});

startApp({
  contract,
  handlers: () => ({ ...auth.handlers, ...appHandlers }),
  beforeWindow: (context) => {
    auth.attach(context); // broadcasts auth:changed, focuses the window on return, restores
  },
  // …
});

const response = await auth.fetch("https://api.example.com/notes");

// src/preload/index.ts
import { AUTH_CHANNELS, exposeBridge } from "@handijitcom/electron/preload";
exposeBridge({
  invoke: { ...AUTH_CHANNELS.invoke, ...appChannels.invoke },
  events: { ...AUTH_CHANNELS.events },
});

// a React page
import { useAuth } from "@handijitcom/electron/auth-react";
const { status, user, error, signIn, cancelSignIn, signOut } = useAuth();
```

Everything about the server is an option, with OAuth 2.0 defaults:

| Option                          | Default                                                                        |
| ------------------------------- | ------------------------------------------------------------------------------ |
| `authorizeUrl`, `tokenEndpoint` | required (https; http only for a loopback host)                                |
| `refreshEndpoint`               | `tokenEndpoint`                                                                |
| `revokeEndpoint`                | none: nothing is revoked on sign-out                                           |
| `authorizeParams`               | none; extra query parameters of the authorization page                         |
| `buildTokenRequest(grant)`      | RFC 6749 form (`grant_type=authorization_code` / `refresh_token`, `client_id`) |
| `buildRevokeRequest(token)`     | RFC 7009 form                                                                  |
| `parseTokenResponse(body)`      | `access_token`, `refresh_token`, `expires_in`; user from `user` or `id_token`  |
| `isAccountAllowed(tokens)`      | every account; `false` ends the sign-in with `ACCOUNT_NOT_ALLOWED`             |
| `apiOrigins`                    | the origin of `tokenEndpoint`; `auth.fetch` refuses any other origin           |
| `returnPage`                    | Turkish texts of the pages the browser shows after the consent page            |

A server with a JSON API, for example:

```ts
createAuth({
  authorizeUrl: "https://www.example.com/panel/desktop-sign-in",
  authorizeParams: { product: "notes" },
  tokenEndpoint: "https://api.example.com/api/public/desktop/token",
  refreshEndpoint: "https://api.example.com/api/auth/refresh",
  revokeEndpoint: "https://api.example.com/api/auth/logout",
  buildTokenRequest: (grant) => ({
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(
      grant.type === "authorization_code"
        ? {
            code: grant.code,
            codeVerifier: grant.codeVerifier,
            redirectUri: grant.redirectUri,
          }
        : { refreshToken: grant.refreshToken }
    ),
  }),
  buildRevokeRequest: (refreshToken) => ({
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ refreshToken }),
  }),
  parseTokenResponse: (body) => {
    const { accessToken, refreshToken, expiresInSeconds, user } =
      body as ServerSession;
    return {
      accessToken,
      refreshToken,
      expiresInSeconds,
      user: { id: String(user.id), name: user.name, email: user.email },
    };
  },
});
```

Failures resolve as `{ ok: false, error }` with a stable code: `SIGN_IN_TIMED_OUT`,
`SIGN_IN_CANCELLED`, `STATE_MISMATCH`, `ACCESS_DENIED`, `CODE_REFUSED`, `RATE_LIMITED`,
`OFFLINE`, `SESSION_ENDED`, `ACCOUNT_NOT_ALLOWED`, `BROWSER_NOT_OPENED`, `LISTENER_FAILED`,
`UNEXPECTED`. Only a refusal of the refresh token (`400`/`401`/`403`) ends a stored session; no
network, a timeout or a `5xx` keep the user signed in. Without operating-system encryption the
session lives in memory only (`isRemembered: false`); plain text is never a fallback.

The listener binds `127.0.0.1` only, checks `Host` (DNS rebinding) and path, compares `state` in
constant time, answers the callback with a `303` to a code-free `/done` page under
`default-src 'none'`, and gives up after 20 refused requests.

## Updates (`/update`, `/update-react`, `/update-ui`)

A thin layer over `electron-updater` that turns its events into one explicit state machine and
joins it with an optional minimum-version policy.

```ts
// main
import { createUpdater, registerUpdateIpc } from "@handijitcom/electron/update";
import electronUpdater from "electron-updater";

let updater: Updater | undefined;
startApp({
  contract,
  handlers: (context) => {
    updater = createUpdater({
      engine: electronUpdater.autoUpdater,
      feedUrl: "https://downloads.example.com/notes/",
      logger: context.logger,
      policy: { url: "https://api.example.com/products/notes/update-policy" },
    });
    registerUpdateIpc({ updater, policy: context.policy });
    return appHandlers;
  },
  // Before the window: a stored "required" verdict shows the gate on the first frame.
  beforeWindow: async () => {
    await updater?.start();
  },
  // …
});

// preload
exposeBridge(withUpdateChannels(channels));

// page
import "@handijitcom/ui/tokens.css";
import "@handijitcom/ui/styles.css";
import "@handijitcom/electron/styles.css";
import {
  UpdateBanner,
  UpdateButton,
  UpdateGate,
} from "@handijitcom/electron/update-ui";

<>
  <UpdateGate productName="Notes">
    <header>
      Notes <UpdateButton />
    </header>
    <Routes />
  </UpdateGate>
  {/* Every screen, the sign-in screen too: "Yeni sürüm (1.5.0) hazır". */}
  <UpdateBanner
    releaseNotesUrl="https://example.com/notes/releases"
    checkRequest={checkRequest}
  />
</>;
```

Han Dijit programs pass
`policy: { url: "https://api.handijit.com/api/public/products/<slug>/update-policy" }`.

- **The feed says what can be installed; the policy says whether the program may go on being
  used.** The updater asks the policy with `GET <url>?os=windows|macos&arch=x64|arm64&channel=stable|beta`
  and reads `latestVersion` and `minSupportedVersion` (`policy.parse` for another shape).
  `200` is a policy, `404` means no release, `429` is obeyed with `Retry-After`.
- **A policy failure never blocks the program.** No answer, an error status, an unreadable
  body or an unreadable stored file leave the stored verdict, or `ok`, in force; `start()`
  never waits for the endpoint. A stored `required` holds for 7 days (`requiredCacheTtlMs`),
  symmetric around the time it was fetched, then weakens to `recommended`.
- **A required update ignores the staged rollout** and is looked for at once; when the feed has
  nothing newer yet the gate retries after 1, 2, 5 and then every 15 minutes.
- **The manual way is the installer on the feed (2.0).** Each `UpdateInfo` carries
  `installerUrl`, the feed's file for this computer (`<feedUrl>/<file>`: the Windows `.exe`, the
  macOS `.dmg`, else its `.zip`; only a file on the feed's own host). When an update fails to
  install, or the build cannot install it, the banner and the gate offer "Kurulum dosyasını
  indir" (`openInstaller`, channel `update:open-installer`: the browser downloads the file);
  without a known installer they say to contact Han Dijit.
- **Nothing overlaps, nothing throws, nothing restarts unasked.** `autoDownload` is `false` by
  default, a downloaded update installs on quit, a failed background check shows nothing.
  Downgrades are refused twice (`allowDowngrade = false` before every check, plus a version
  comparison).
- **Builds that cannot update themselves say so**: `unsupported` with `development`,
  `unsigned` (macOS without a Developer ID signature) or `platform`.

The state is one frozen, serializable object with a `revision`; statuses are `idle`,
`unsupported`, `checking`, `not-available`, `available`, `downloading`, `downloaded`, `error`,
verdicts `ok`, `recommended`, `required`, error codes `OFFLINE`, `SERVER`, `INVALID_FEED`,
`CHECKSUM`, `SIGNATURE`, `DISK`, `INSTALL`, `NOT_IN_APPLICATIONS`, `UNKNOWN` (messages are
Turkish; `errorMessages` replaces them, `labels` replaces the component texts).

`UpdateGate` covers the window while the verdict is `required` and keeps the program mounted
behind it, `inert`. `UpdateBanner` is the notice of every screen: a card in a corner
(`placement`, `inset`) that never blocks the program, with "Güncelle" and the release notes
(`releaseNotesUrl`) when a version is published, the progress while it downloads, "Yeniden
başlat ve kur" when it is ready and the failure with a retry; "Sonra" hides it until there is
something new. Change `checkRequest` (a counter) when the user asks for a check from a menu: the
banner runs it and answers "checking", "up to date" (for `upToDateMs`) or why not. It draws
nothing while an update is required. `createUpdater({ beforeInstall })` runs before the program
quits to install (save settings, drafts), for at most `beforeInstallTimeoutMs` (5 s); a hook that
fails or hangs never stops the install. `UpdateButton` renders nothing while there is nothing to do;
`isAlwaysVisible` makes it a settings-page control. Both draw with `@handijitcom/ui` 3 and its
tokens; `useUpdate()` gives a program with its own design the same state.

## What `/main` enforces

- **Window:** `sandbox`, `contextIsolation`, `webSecurity` on; `nodeIntegration` (also in
  workers and sub-frames), `webviewTag`, `allowRunningInsecureContent`, `experimentalFeatures`,
  `navigateOnDragDrop` off (`ENFORCED_WEB_PREFERENCES`); no field to change them. Navigation
  and redirects away from the app are cancelled, `window.open` is denied, `<webview>` is
  prevented.
- **External links:** only `https://` URLs of `externalHosts` reach `shell.openExternal`, never
  with credentials. Default: none.
- **Permissions:** the app's own page may write to the clipboard (`navigator.clipboard.writeText`)
  without a setting; every other permission, reading the clipboard included, is denied unless
  listed in `permissions`. The window and the frame that asks must both be the app's, so a framed
  foreign page gets none. Device access is denied, but for the one serial port the user chose
  (`serialPort`).
- **`app://`:** `GET`/`HEAD` only, one host, the path checked after decoding, a missing asset is
  a 404, every response carries the CSP (a `documentPolicies` file its own) and `nosniff`.
- **Frames:** none (`frame-src 'none'`) unless `contentSecurityPolicy.frameSrc` names documents.
- **IPC:** sender frame → input schema → handler → output schema, in that order; a throwing
  handler reaches the renderer as `[HANDLER_FAILED] <channel>` only; events are validated and go
  only to the app's pages. No generic `invoke(channel)` gate exists.
- **Data:** settings validated on every read and write, written atomically, a corrupt file set
  aside (`<name>.corrupt-<time>`) and the defaults used; a temporary file a killed run left is
  removed at open; a quit waits for the writes still running (`will-quit`, at most
  `quitFlushTimeoutMs`, default 3000; `store.flush()` waits on demand); secrets via `safeStorage`
  only, failing closed (also on Linux's `basic_text`).
- **Logging:** JSON lines in `app.getPath("logs")`, rotated, asynchronous, every value through
  the redactor (secret-looking keys, bearer tokens, JWTs, URL secrets, e-mail addresses).

## Migrating from `@handijit/electron`, `@handijit/auth`, `@handijit/electron-update`

| Before                                                             | Now                                                                                                                     |
| ------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------- |
| `@handijit/electron[/main\|/preload\|/renderer]`                   | `@handijitcom/electron[/main\|/preload\|/renderer]` (same API)                                                          |
| `@handijit/auth` `authContract`, `/main` `createAuth`              | `@handijitcom/electron/auth`                                                                                            |
| `@handijit/auth/preload` `AUTH_CHANNELS`                           | `@handijitcom/electron/preload` (or `.`)                                                                                |
| `@handijit/auth/renderer` `getAuthStore`, `/react` `useAuth`       | `@handijitcom/electron/renderer`, `@handijitcom/electron/auth-react`                                                    |
| `createAuth({ product })` against the Han Dijit panel              | `createAuth({ authorizeUrl, tokenEndpoint, … })`; pass `authorizeParams: { product }` and the JSON builders shown above |
| `auth.client` (API client of `@handijit/core`)                     | `auth.fetch` and `auth.getAccessToken()`                                                                                |
| `AuthUser.id: number`                                              | `AuthUser.id: string`; `name`, `email` may be `null`                                                                    |
| `NOT_A_CUSTOMER`                                                   | `ACCOUNT_NOT_ALLOWED` (`403`, or `isAccountAllowed`); new `ACCESS_DENIED`                                               |
| `@handijit/electron-update/main` `createUpdater({ product, api })` | `@handijitcom/electron/update` `createUpdater({ feedUrl, policy: { url } })`                                            |
| `@handijit/electron-update/preload\|/renderer\|/react\|/ui`        | `@handijitcom/electron/preload`, `/renderer`, `/update-react`, `/update-ui`                                             |
| `@handijit/electron-update/styles.css`                             | `@handijitcom/electron/styles.css` (needs `@handijitcom/ui` 3 tokens)                                                   |
| `onCorrupt(backupPath: string)`                                    | `onCorrupt(backupPath: string \| null)`                                                                                 |
| `@handijit/core` (PKCE and version helpers)                        | `@handijitcom/api-client` ^1, an optional peer of `/auth` and `/update`                                                 |

## Development

```sh
npm ci --ignore-scripts   # no Electron binary is downloaded; the tests mock `electron`
npm run verify            # lint + prettier, typecheck, unit tests (100% coverage), build + verify-build, size, publint + attw
```

The tests are unit tests only (`vi.mock("electron")`, jsdom and Testing Library for the page
entries); there is no real-Electron or browser test in this package. Behaviour the mocks cannot
know is measured by the programs that use it. The page tests run twice, on React 19 and on
React 18 from the private `react18/` workspace, since the peer range starts at 18.

ESLint, Prettier, the TypeScript base and the Vitest preset come from `@handijitcom/config`
(the library preset, with one layer per entry in `eslint.config.mjs`). CI runs `verify` and the
tarball smoke test on Node 24 (the engines floor) and 26 (the Active LTS) for every pull request
and every push to a branch other than `master`.

## Releasing

A push to `master` with a version that is not on npm yet runs `.github/workflows/publish.yml`:
the same gates, a smoke test of the packed tarball (`.` and `./renderer`, ESM and CommonJS),
`npm publish --provenance` with the repository secret `NPM_ACCESS_TOKEN`, the `v<version>` tag
and the GitHub Release from `CHANGELOG.md`.

## License

MIT
