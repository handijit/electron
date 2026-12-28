// The smallest program on the built package: it claims its data folder, "opens" it and says what happened.
// Every line goes to a file outside the data folder, so the folder shows only what the program itself wrote.
const { appendFileSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");

const { app } = require("electron");

const { acquireSingleInstance, claimSingleInstance } = require(
  process.env.INSTANCE_ENTRY
);

const folder = process.env.INSTANCE_FOLDER;
const closing = Number(process.env.INSTANCE_CLOSING ?? 0);
const say = (what) =>
  appendFileSync(process.env.INSTANCE_EVENTS, `${process.pid} ${what}\n`);

app.setPath("userData", folder);
app.dock?.hide();

if (claimSingleInstance()) {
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
    if (argv.includes("--leave")) app.quit();
  });
  void app.whenReady().then(() => {
    say("ready");
    if (!process.argv.includes("--relaunch")) return;
    app.relaunch({ args: [__dirname] });
    app.quit();
  });
} else say("lost");
