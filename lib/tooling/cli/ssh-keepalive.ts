import type { System } from "./system";

/** What the program's repository uses for ssh once this ran: keepalives every 30 s, 20 misses. */
const KEEPALIVE_COMMAND =
  "ssh -o ServerAliveInterval=30 -o ServerAliveCountMax=20";

const isSshRemote = (url: string): boolean =>
  /^ssh:\/\//.test(url) || /^[\w.-]+@[\w.-]+:/.test(url);

/**
 * `git push` opens the connection before the pre-push hook and leaves it idle while the full
 * verify runs (about 30 minutes with the QA gates); GitHub closes an idle ssh connection, so the
 * push failed after a green verify (oto-servis 1.0.0, 19 Dec 2026). A repository whose `origin`
 * is an ssh address gets `core.sshCommand` with keepalives in its own (local) git config, once;
 * a value the owner set is never changed, and an https remote needs nothing.
 */
const ensureSshKeepalive = (system: System): void => {
  const remote = system.run("git", ["remote", "get-url", "origin"], {
    quiet: true,
  });
  if (remote.status !== 0 || !isSshRemote(remote.stdout.trim())) return;
  const current = system.run(
    "git",
    ["config", "--local", "--get", "core.sshCommand"],
    { quiet: true }
  );
  if (current.status === 0 && current.stdout.trim() !== "") return;
  const set = system.run(
    "git",
    ["config", "--local", "core.sshCommand", KEEPALIVE_COMMAND],
    { quiet: true }
  );
  if (set.status === 0)
    system.log(
      "  git: ssh keepalives set for this repository (a long verify no longer drops the push)"
    );
};

export { ensureSshKeepalive, KEEPALIVE_COMMAND };
