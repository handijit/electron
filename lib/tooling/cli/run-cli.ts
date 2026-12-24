import { publishChannel, rollbackChannel } from "./channel";
import { checkDeps } from "./check-deps";
import { checkFuses } from "./check-fuses";
import { installTest } from "./install-test";
import { release } from "./release";
import { releaseAll } from "./release-all";
import { smoke } from "./smoke";
import { ensureSshKeepalive } from "./ssh-keepalive";
import { CommandError, fail } from "./system";
import type { System } from "./system";
import { verifyOnce } from "./verify-stamp";

const USAGE = `usage: handijit-desktop <command>
  release [--dry-run] [--verify]  the local release on the owner's Mac (--verify: run the
                                  program's verify even if this content already passed it)
  publish-channel [--version <v>] lets the installed programs see a version, once the panel
                                  publishes it on every platform (a draft is refused)
  rollback-channel --to <v>       the channel files written anew from an earlier version's files
  release-all --engine <name@version> --programs <dir,dir…> --note <text> [--note …]
              [--minor] [--dry-run]
                                  every program of an engine: the engine bound exactly, the
                                  version raised and dated, committed, verified, pushed and
                                  released as drafts; publishing stays in the panel (--dry-run:
                                  each program's dry run, then the tree put back)
  verify [--force] [--touches <test> …]
                                  npm run verify once per content: a pass on a clean tree is
                                  stamped in this computer's cache and the same content is not
                                  verified again (--force runs it anyway); of the e2e tests only
                                  those run that did not pass on what they read. --touches names
                                  the tests a fix of the screens touches (file or title), the
                                  others keep their pass; not taken when more than drawing
                                  changed. An ssh origin gets
                                  keepalives so the push survives a long verify (the pre-push
                                  hook's command)
  smoke [--app <executable>] [--activation]
                                  the first screen over CDP (built out/ or a packaged program;
                                  --activation: a production build's license activation screen)
  install-test <installer A> <B>  Windows: install, smoke, update over it, smoke again
  check-fuses <app or exe>…       the packaged fuses against ELECTRON_APP section 12
  check-deps                      every package the built main side loads is packaged`;

const valueOf = (args: readonly string[], flag: string): string | undefined => {
  const index = args.indexOf(flag);
  return index === -1 ? undefined : args[index + 1];
};

/**
 * The `handijit-desktop` command: one copy of a program's release, smoke test, Windows
 * install test and fuse check for every Han Dijit program. Answers the exit code; a failure
 * prints its message.
 */
const runCli = async (
  system: System,
  argv: readonly string[]
): Promise<number> => {
  const [command, ...args] = argv;
  try {
    switch (command) {
      case "release":
        await release(system, {
          dryRun: args.includes("--dry-run"),
          forceVerify: args.includes("--verify"),
        });
        return 0;
      case "publish-channel": {
        const version = valueOf(args, "--version");
        await publishChannel(system, version === undefined ? {} : { version });
        return 0;
      }
      case "rollback-channel":
        rollbackChannel(system, {
          to:
            valueOf(args, "--to") ??
            fail("--to names the version to go back to"),
        });
        return 0;
      case "release-all":
        releaseAll(system, {
          engine: valueOf(args, "--engine") ?? "",
          programs: (valueOf(args, "--programs") ?? "")
            .split(",")
            .map((each) => each.trim())
            .filter((each) => each !== ""),
          notes: args.flatMap((arg, index) =>
            arg === "--note" && args[index + 1] !== undefined
              ? [args[index + 1] as string]
              : []
          ),
          minor: args.includes("--minor"),
          dryRun: args.includes("--dry-run"),
        });
        return 0;
      case "verify":
        ensureSshKeepalive(system);
        verifyOnce(system, {
          reuse: !args.includes("--force"),
          forceFlag: "--force",
          touches: args.flatMap((arg, index) =>
            arg === "--touches" ? [args[index + 1] ?? ""].filter(Boolean) : []
          ),
        });
        return 0;
      case "smoke": {
        const app = valueOf(args, "--app");
        await smoke(system, {
          ...(app === undefined ? {} : { app }),
          ...(args.includes("--activation") ? { activation: true } : {}),
        });
        return 0;
      }
      case "install-test":
        await installTest(system, args, (exe) =>
          smoke(system, { app: exe, isolate: false })
        );
        return 0;
      case "check-fuses":
        checkFuses(system, args);
        return 0;
      case "check-deps":
        checkDeps(system);
        return 0;
      default:
        system.error(USAGE);
        return 2;
    }
  } catch (error) {
    system.error(
      error instanceof CommandError
        ? `x ${error.message}`
        : `x ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`
    );
    return 1;
  }
};

export { runCli };
