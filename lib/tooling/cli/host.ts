import type { Checksums } from "../release-plan";
import { CommandError } from "./system";
import type { System } from "./system";

/** A refusal that trying again does not change. */
class FinalError extends CommandError {}

/**
 * What every `ssh` and `scp` of the publishing commands is given. A connection that dies without a
 * word would hang the command for ever; with these it fails in about a minute, connected or still
 * connecting, and `persist` can try again.
 */
const SSH_OPTIONS = [
  "-o",
  "BatchMode=yes",
  "-o",
  "ConnectTimeout=20",
  "-o",
  "ServerAliveInterval=15",
  "-o",
  "ServerAliveCountMax=4",
] as const;

/** A dropped connection is waited out for some four minutes; a longer one is resumed by hand. */
const WAITS_MS = [5_000, 15_000, 30_000, 60_000, 120_000] as const;

/** Does a step over the network again until it goes through; the step must bear being repeated. */
const persist = async <Value>(
  system: System,
  what: string,
  step: (attempt: number) => Value | Promise<Value>
): Promise<Value> => {
  for (const [index, wait] of WAITS_MS.entries())
    try {
      return await step(index);
    } catch (error) {
      if (error instanceof FinalError) throw error;
      system.log(
        `  ! ${what}: ${error instanceof Error ? error.message : String(error)}; again in ${String(wait / 1000)} s`
      );
      await system.sleep(wait);
    }
  return step(WAITS_MS.length);
};

/** A file on the download host as it is now: its size and SHA-512. It must be there. */
const measureOnHost = (
  ssh: (command: string) => string,
  remoteDir: string,
  file: string
): Checksums[string] => {
  const path = `'${remoteDir}/${file}'`;
  const [size, sha512] = ssh(
    `test -f ${path} && stat -c %s ${path} && openssl dgst -sha512 -binary ${path} | openssl base64 -A`
  ).split("\n") as [string, string];
  return { size: Number(size), sha512: sha512.trim() };
};

export { FinalError, measureOnHost, persist, SSH_OPTIONS };
