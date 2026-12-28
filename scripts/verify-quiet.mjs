// Starts the built package in the real Electron with `--handijit-quiet` and proves that it never takes the
// screen from the person who works on it, and still draws: what the mocked tests cannot see. Runs where
// Electron's binary is installed, as verify-instances does.
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const LIMIT_MS = 30_000;

let binary;
try {
  const root = resolve("node_modules/electron");
  binary = join(root, "dist", readFileSync(join(root, "path.txt"), "utf8"));
} catch {
  console.log(
    "quiet: SKIPPED, Electron's binary is not installed on this machine"
  );
  process.exit(0);
}

/** The process in front (macOS); the person may change it meanwhile, so only ours is a failure. */
const frontPid = () => {
  if (process.platform !== "darwin") return undefined;
  const front = execFileSync("lsappinfo", ["front"], { encoding: "utf8" });
  const info = execFileSync(
    "lsappinfo",
    ["info", "-only", "pid", front.trim()],
    { encoding: "utf8" }
  );
  return Number(/\d+/.exec(info)?.[0]);
};

const folder = mkdtempSync(join(tmpdir(), "quiet-"));
const answer = join(folder, "answer.json");
const env = {
  ...process.env,
  QUIET_ENTRY: resolve("build/main.cjs"),
  QUIET_FOLDER: join(folder, "user"),
  QUIET_ANSWER: answer,
};
delete env.ELECTRON_RUN_AS_NODE;
const child = spawn(
  binary,
  [resolve("scripts/quiet-app"), "--handijit-quiet", "--use-mock-keychain"],
  { env, stdio: "ignore" }
);
let hasEnded = false;
child.on("exit", () => {
  hasEnded = true;
});

const failures = [];
let looks = 0;
const limit = Date.now() + LIMIT_MS;
while (!hasEnded && Date.now() < limit) {
  looks += 1;
  if (frontPid() === child.pid && failures.length === 0)
    failures.push("the program came to the front");
  await new Promise((done) => setTimeout(done, 50));
}
if (!hasEnded) {
  child.kill("SIGKILL");
  failures.push("the program did not end");
}
const windows = existsSync(answer)
  ? JSON.parse(readFileSync(answer, "utf8"))
  : [];
if (windows.length !== 2) failures.push("the windows did not answer");
for (const [index, window] of windows.entries()) {
  if (!window.isVisible) failures.push(`window ${index + 1} is not open`);
  // Linux has no window opacity.
  if (process.platform !== "linux" && window.opacity !== 0)
    failures.push(`window ${index + 1} can be seen`);
  const [blue, green, red] = window.colour;
  if (!(green > 200 && blue < 100 && red < 140))
    failures.push(
      `window ${index + 1} has not drawn (${window.colour.join(", ")})`
    );
}
if (windows.filter((window) => window.isFocused).length !== 1)
  failures.push("the program does not see one of its windows as focused");
rmSync(folder, { recursive: true, force: true, maxRetries: 5 });

if (failures.length > 0) {
  console.error(`quiet: ${failures.join("; ")}`);
  process.exit(1);
}
console.log(
  `quiet: two windows open, unseen and drawn; never in front in ${looks} looks`
);
