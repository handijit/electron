// The smallest program on the built package: it claims its data folder, "opens" it and says what happened.
// Every line goes to a file outside the data folder, so the folder shows only what the program itself wrote.
const { appendFileSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");

const { app } = require("electron");

const { acquireSingleInstance, claimSingleInstance, startApp } = require(
  process.env.INSTANCE_ENTRY
);

const folder = process.env.INSTANCE_FOLDER;
const closing = Number(process.env.INSTANCE_CLOSING ?? 0);
const say = (what) =>
  appendFileSync(process.env.INSTANCE_EVENTS, `${process.pid} ${what}\n`);

app.setPath("userData", folder);
app.dock?.hide();

/** A whole program (`startApp`): it opens a window and does its last work after it can no longer stay. */
const runProgram = async () => {
  const context = await startApp({
    contract: { invoke: {}, events: {} },
    rendererRoot: __dirname,
    window: { show: false },
    handlers: () => ({}),
  });
  if (process.env.INSTANCE_INSTALLS) context.onReopen(() => false);
  app.on("browser-window-created", () => say("window-while-ending"));
  let isEnding = false;
  let isDone = false;
  app.on("before-quit", (event) => {
    if (isDone) return;
    event.preventDefault();
    if (isEnding) return;
    isEnding = true;
    context.beginEnding();
    say("closing");
    setTimeout(() => {
      say("last-work-done");
      isDone = true;
      app.quit();
    }, closing);
  });
  say("ready");
};

const isOurs = claimSingleInstance();
if (isOurs && process.env.INSTANCE_PROGRAM) {
  say("open");
  process.on("exit", () => say("closed"));
  void runProgram();
} else if (isOurs) {
  say("open");
  writeFileSync(join(folder, `data-${process.pid}`), "");
  process.on("exit", () => say("closed"));
  if (!acquireSingleInstance(() => say("second"))) say("lost-its-own-lock");
  // Work a quit waits for, as the last backup or a settings file is.
  let held = closing > 0;
  app.on("will-quit", (event) => {
    if (!held) return;
    event.preventDefault();
    say("closing");
    setTimeout(() => {
      held = false;
      app.quit();
    }, closing);
  });
  app.on("second-instance", (_event, argv) => {
    if (!argv.includes("--crash")) return;
    say("closed");
    process.kill(process.pid, "SIGKILL");
  });
  void app.whenReady().then(() => {
    say("ready");
    if (!process.argv.includes("--relaunch")) return;
    app.relaunch({ args: [__dirname] });
    app.quit();
  });
} else say("lost");
