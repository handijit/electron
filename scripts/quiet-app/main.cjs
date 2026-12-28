// A program on the built package that asks for the front in every way a program can, then says how its
// windows stand and what they have drawn.
const { writeFileSync } = require("node:fs");
const { setTimeout: wait } = require("node:timers/promises");

const { app, BrowserWindow } = require("electron");

const { startApp } = require(process.env.QUIET_ENTRY);

app.setPath("userData", process.env.QUIET_FOLDER);

/** The middle of what the window has drawn, as blue, green, red. */
const colourOf = async (window) => {
  const image = await window.webContents.capturePage();
  const { width, height } = image.getSize();
  const bitmap = image.toBitmap();
  const at = 4 * (width * Math.floor(height / 2) + Math.floor(width / 2));
  return [...bitmap.subarray(at, at + 3)];
};

const run = async () => {
  const context = await startApp({
    contract: { invoke: {}, events: {} },
    rendererRoot: __dirname,
    window: {},
    handlers: () => ({}),
  });
  // One the package does not open, as app-kit's own windows are.
  const other = new BrowserWindow({ width: 400, height: 300, show: false });
  await other.loadURL("data:text/html,<html style='background:rgb(0,255,0)'>");
  await wait(2_000);
  other.show();
  other.focus();
  other.maximize();
  other.minimize();
  await wait(1_000);
  other.restore();
  app.emit("activate");
  context.getWindow().hide();
  app.emit("activate");
  context.showWindow();
  app.focus({ steal: true });
  await wait(1_000);
  const windows = [];
  for (const window of [context.getWindow(), other])
    windows.push({
      isVisible: window.isVisible(),
      isFocused: window.isFocused(),
      opacity: window.getOpacity(),
      colour: await colourOf(window),
    });
  writeFileSync(process.env.QUIET_ANSWER, JSON.stringify(windows));
  app.quit();
};

void run();
