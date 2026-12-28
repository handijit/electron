// Starts the built package in the real Electron, twice at the same moment, and proves that one data folder
// is never open in two processes: what the mocked tests cannot see. Runs where Electron's binary is
// installed; a machine that installs without it (`npm ci --ignore-scripts`) says so and goes on.
import { spawn } from "node:child_process";
import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const GAPS_MS = [0, 100, 300];
const PAIRS = Number(process.env.INSTANCE_PAIRS ?? 20);
const RESTARTS = 5;
const LAST_MOMENTS = 24;
const LIMIT_MS = 20_000;

let binary;
try {
  const root = resolve("node_modules/electron");
  binary = join(root, "dist", readFileSync(join(root, "path.txt"), "utf8"));
} catch {
  console.log(
    "instances: SKIPPED, Electron's binary is not installed on this machine"
  );
  process.exit(0);
}

const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const failures = [];
const running = new Set();

const scene = () => {
  const root = mkdtempSync(join(tmpdir(), "instances-"));
  const folder = join(root, "user");
  const events = join(root, "events.txt");
  writeFileSync(events, "");
  const lines = () => readFileSync(events, "utf8").split("\n").filter(Boolean);
  return {
    lines,
    count: (what) => lines().filter((line) => line.endsWith(` ${what}`)).length,
    files: () => readdirSync(folder).filter((name) => name.startsWith("data-")),
    start: (args = [], closing = 0, more = {}) => {
      const env = {
        ...process.env,
        INSTANCE_ENTRY: resolve("build/main.cjs"),
        INSTANCE_FOLDER: folder,
        INSTANCE_EVENTS: events,
        INSTANCE_CLOSING: String(closing),
        ...more,
      };
      delete env.ELECTRON_RUN_AS_NODE;
      const child = spawn(
        binary,
        [resolve("scripts/instance-app"), "--handijit-quiet", ...args],
        { env, stdio: "ignore" }
      );
      const one = { pid: child.pid, code: undefined, child };
      running.add(one);
      child.on("exit", (code, signal) => {
        one.code = code ?? signal;
        running.delete(one);
      });
      return one;
    },
    /** Ends whatever is still open, also a process that started itself. */
    stop: async () => {
      const ended = lines().filter((line) => line.endsWith(" closed"));
      for (const line of lines().filter((each) => each.endsWith(" open")))
        if (!ended.includes(line.replace("open", "closed")))
          try {
            process.kill(Number.parseInt(line, 10), "SIGKILL");
          } catch {
            // It ended by itself.
          }
      await wait(200);
      rmSync(root, { recursive: true, force: true, maxRetries: 5 });
    },
    end: () => rmSync(root, { recursive: true, force: true, maxRetries: 5 }),
  };
};

const until = async (check) => {
  const limit = Date.now() + LIMIT_MS;
  while (!check()) {
    if (Date.now() > limit) return false;
    await wait(25);
  }
  return true;
};

/** Whether the folder was ever open twice: an "open" before the earlier one's "closed". */
const openTwice = (lines) => {
  const open = new Set();
  for (const line of lines) {
    const [pid, what] = line.split(" ");
    if (what === "closed") open.delete(pid);
    if (what !== "open") continue;
    if (open.size > 0) return true;
    open.add(pid);
  }
  return false;
};

const expect = (name, ok, lines) => {
  if (!ok) failures.push(`${name}\n    ${lines.join("\n    ")}`);
};

const kill = async (one) => {
  if (one.code !== undefined) return;
  one.child.kill("SIGKILL");
  await until(() => one.code !== undefined);
};

for (const gap of GAPS_MS) {
  let slowest = 0;
  for (let index = 0; index < PAIRS; index += 1) {
    const at = scene();
    const first = at.start();
    if (gap > 0) await wait(gap);
    const from = Date.now();
    const second = at.start();
    const pair = [first, second];
    await until(
      () =>
        pair.some((one) => one.code !== undefined) &&
        at.count("ready") > 0 &&
        at.count("second") > 0
    );
    slowest = Math.max(slowest, Date.now() - from);
    // A second owner would show itself in this time.
    await wait(200);
    const left = pair.filter((one) => one.code === undefined);
    const lost = pair.find((one) => one.code !== undefined);
    expect(
      `${gap} ms, pair ${index + 1}: one lives, the other leaves cleanly and calls it`,
      left.length === 1 &&
        lost?.code === 0 &&
        at.count("open") === 1 &&
        at.count("lost") === 1 &&
        at.count("second") === 1 &&
        at.files().join() === `data-${left[0].pid}`,
      [...at.lines(), `exit codes ${pair.map((one) => one.code).join(", ")}`]
    );
    for (const one of pair) await kill(one);
    at.end();
  }
  console.log(
    `instances: ${gap} ms apart, ${PAIRS} pairs, slowest settled in ${slowest} ms`
  );
}

for (let index = 0; index < RESTARTS; index += 1) {
  // A crash leaves its files behind; the next launch opens all the same.
  const crash = scene();
  const crashed = crash.start();
  await until(() => crash.count("ready") === 1);
  await kill(crashed);
  const from = Date.now();
  const next = crash.start();
  const opened = await until(() => crash.count("ready") === 2);
  const took = Date.now() - from;
  expect(
    `crash ${index + 1}: opens again`,
    opened && next.code === undefined,
    crash.lines()
  );
  await kill(next);
  crash.end();

  // An updater or the user starts the program while the old process is still ending.
  const handover = scene();
  const old = handover.start([], 1_000);
  await until(() => handover.count("ready") === 1);
  old.child.kill("SIGTERM");
  await until(() => handover.count("closing") === 1);
  const fresh = handover.start();
  const opens = await until(() => handover.count("ready") === 2);
  await until(() => old.code !== undefined);
  expect(
    `handover ${index + 1}: the new one opens once the old one has ended`,
    opens &&
      old.code === 0 &&
      fresh.code === undefined &&
      !openTwice(handover.lines()),
    [...handover.lines(), `exit code ${old.code}`]
  );
  await kill(fresh);
  handover.end();

  // The program restarts itself.
  const relaunch = scene();
  const before = relaunch.start(["--relaunch"]);
  const again = await until(() => relaunch.count("ready") === 2);
  await until(() => before.code !== undefined);
  expect(
    `relaunch ${index + 1}: opens again after itself`,
    again && before.code === 0 && !openTwice(relaunch.lines()),
    [...relaunch.lines(), `exit code ${before.code}`]
  );
  await relaunch.stop();

  // The owner crashes in the very moment a launch calls it: that launch starts itself again and opens.
  const missed = scene();
  const leaving = missed.start();
  await until(() => missed.count("ready") === 1);
  missed.start(["--crash"]);
  const answered = await until(() => missed.count("ready") === 2);
  await until(() => leaving.code !== undefined);
  expect(
    `missed call ${index + 1}: the caller opens by itself`,
    answered && leaving.code === "SIGKILL" && !openTwice(missed.lines()),
    [...missed.lines(), `exit code ${leaving.code}`]
  );
  await missed.stop();
  // The user opens the program again, twice, while it takes its last backup: it ends whole, then opens once.
  const reopened = scene();
  const program = { INSTANCE_PROGRAM: "1" };
  const ending = reopened.start([], 1_000, program);
  await until(() => reopened.count("ready") === 1);
  ending.child.kill("SIGTERM");
  await until(() => reopened.count("closing") === 1);
  const clicks = [
    reopened.start([], 1_000, program),
    reopened.start([], 1_000, program),
  ];
  const isBack = await until(() => reopened.count("ready") === 2);
  await until(() => ending.code !== undefined);
  await wait(500);
  expect(
    `reopened while ending ${index + 1}: ends whole, then opens once`,
    isBack &&
      ending.code === 0 &&
      clicks.every((one) => one.code === 0) &&
      reopened.count("last-work-done") === 1 &&
      reopened.count("open") === 2 &&
      reopened.count("window-while-ending") === 0 &&
      !openTwice(reopened.lines()),
    [...reopened.lines(), `exit code ${ending.code}`]
  );
  await reopened.stop();

  // The same while an installer waits to open the program: nothing starts beside it.
  const installing = scene();
  const updating = installing.start([], 1_000, {
    ...program,
    INSTANCE_INSTALLS: "1",
  });
  await until(() => installing.count("ready") === 1);
  updating.child.kill("SIGTERM");
  await until(() => installing.count("closing") === 1);
  const click = installing.start([], 1_000, program);
  await until(() => updating.code !== undefined);
  await wait(1_500);
  expect(
    `reopened while updating ${index + 1}: left to the installer`,
    updating.code === 0 && click.code === 0 && installing.count("open") === 1,
    [...installing.lines(), `exit code ${updating.code}`]
  );
  await installing.stop();
  if (index === 0) console.log(`instances: opened ${took} ms after a crash`);
}

// Opened again, twice, at every moment of the old process's last steps: it ends whole, one of the new ones opens.
for (let index = 0; index < LAST_MOMENTS; index += 1) {
  const at = scene();
  const program = { INSTANCE_PROGRAM: "1" };
  const old = at.start([], index * 8, program);
  await until(() => at.count("ready") === 1);
  old.child.kill("SIGTERM");
  await until(() => at.count("closing") === 1);
  const clicks = [at.start([], 0, program), at.start([], 0, program)];
  const isBack = await until(() => at.count("ready") === 2);
  await until(() => old.code !== undefined);
  await wait(400);
  expect(
    `last moment ${index * 8} ms: ends whole, then opens once`,
    isBack &&
      old.code === 0 &&
      clicks.every((one) => one.code === undefined || one.code === 0) &&
      at.count("open") === 2 &&
      !openTwice(at.lines()),
    [
      ...at.lines(),
      `exit codes ${[old, ...clicks].map((one) => one.code).join(", ")}`,
    ]
  );
  await at.stop();
}

for (const one of running) one.child.kill("SIGKILL");
if (failures.length > 0) {
  console.error(`instances: ${failures.length} failed`);
  for (const failure of failures) console.error(`  ${failure}`);
  process.exit(1);
}
console.log(
  `instances: ${GAPS_MS.length * PAIRS} pairs, ${RESTARTS} crashes, ${RESTARTS} handovers, ${RESTARTS} relaunches, ${RESTARTS} missed calls, ${RESTARTS} reopened while ending, ${RESTARTS} while updating, ${LAST_MOMENTS} last moments passed`
);
