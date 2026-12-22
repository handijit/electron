import { readFile, rm } from "node:fs/promises";
import { join } from "node:path";

import { app, safeStorage } from "electron";

import MOCK_KEYCHAIN_SWITCH from "../shared/mock-keychain-switch.constants";
import writeFileAtomic from "./atomic-write.helper";

type SecretStoreOptions = {
  /** Folder of the encrypted files. Default: `<userData>/secrets`. */
  directory?: string;
};

/** What `read` finds under a name. */
type SecretReading =
  | { readonly status: "found"; readonly value: string }
  /** Never stored here. */
  | { readonly status: "missing" }
  /** Stored, but the operating system does not open it now; the file is kept as it is. */
  | { readonly status: "unreadable" };

/** Secrets encrypted with the operating system's key store. Main process only. */
type SecretStore = {
  /** Whether secrets can be stored on this machine right now. */
  readonly isAvailable: () => Promise<boolean>;
  /** Reads a secret. `null` when it does not exist, cannot be decrypted, or encryption is unavailable. */
  readonly get: (name: string) => Promise<string | null>;
  /** Stores a secret. Rejects with `SecretStoreUnavailableError` instead of writing plain text. */
  readonly set: (name: string, value: string) => Promise<void>;
  /** Removes a secret. Removing a missing one is not an error. */
  readonly delete: (name: string) => Promise<void>;
};

/** What `createSecretStore` makes: a `SecretStore` that can also say why a secret has no value. */
type SecretVault = SecretStore & {
  /**
   * Reads a secret whose loss would cost data (an encrypted data file's key): it says why there is
   * no value, never removes what it cannot decrypt, and rejects with `SecretStoreUnavailableError`
   * when the operating system offers no encryption.
   */
  readonly read: (name: string) => Promise<SecretReading>;
};

/** Thrown by `set` and `read` when the operating system offers no real encryption. Nothing was written. */
class SecretStoreUnavailableError extends Error {
  readonly code = "SECRET_STORE_UNAVAILABLE" as const;

  constructor() {
    super(
      "Secret storage is unavailable: the operating system offers no encryption key store, so the secret was not stored"
    );
    this.name = "SecretStoreUnavailableError";
  }
}

// The name becomes a file name: no separators, no dots first, nothing a file system folds.
const NAME_PATTERN = /^[a-z0-9][a-z0-9._-]{0,63}$/;

// The process's secrets under `--use-mock-keychain`, shared by every store like a key store would be.
const mockKeychain = new Map<string, string>();

const checkName = (name: string): string => {
  if (!NAME_PATTERN.test(name)) {
    throw new TypeError(
      `secretStore: name ${JSON.stringify(name)} must be 1-64 characters of a-z, 0-9, ".", "_" or "-", starting with a letter or digit`
    );
  }
  return name;
};

const createMockSecretStore = (): SecretVault => ({
  isAvailable: async () => true,
  get: async (name) => mockKeychain.get(checkName(name)) ?? null,
  read: async (name) => {
    const value = mockKeychain.get(checkName(name));
    return value === undefined
      ? { status: "missing" }
      : { status: "found", value };
  },
  set: async (name, value) => void mockKeychain.set(checkName(name), value),
  delete: async (name) => void mockKeychain.delete(checkName(name)),
});

/**
 * Creates the secret store. It fails closed: without OS-backed encryption (including Linux's
 * `basic_text` backend, which encrypts with a hard-coded password) nothing is stored and
 * nothing is read, so the user signs in again instead of having a token lie on disk.
 *
 * Started with `--use-mock-keychain` (`MOCK_KEYCHAIN_SWITCH`, the smoke test's launch), the store
 * keeps secrets in this process's memory and never calls `safeStorage`: the user's key store is
 * neither read nor written.
 *
 * Any call may wait on an operating system prompt (macOS asks for the keychain item of a build it
 * does not know yet). Never await it before the window: `startApp`'s `afterWindow` is its place.
 */
const createSecretStore = ({
  directory,
}: SecretStoreOptions = {}): SecretVault => {
  if (app.commandLine.hasSwitch(MOCK_KEYCHAIN_SWITCH))
    return createMockSecretStore();
  const folder = directory ?? join(app.getPath("userData"), "secrets");
  const pathOf = (name: string): string =>
    join(folder, `${checkName(name)}.bin`);

  const isAvailable = async (): Promise<boolean> => {
    if (!app.isReady()) return false;
    if (
      process.platform === "linux" &&
      safeStorage.getSelectedStorageBackend() === "basic_text"
    ) {
      return false;
    }
    return safeStorage.isAsyncEncryptionAvailable().catch(() => false);
  };

  const set = async (name: string, value: string): Promise<void> => {
    const path = pathOf(name);
    if (!(await isAvailable())) throw new SecretStoreUnavailableError();
    await writeFileAtomic(path, await safeStorage.encryptStringAsync(value));
  };

  const remove = async (name: string): Promise<void> => {
    await rm(pathOf(name), { force: true });
  };

  const decrypt = async (name: string, encrypted: Buffer): Promise<string> => {
    const { result, shouldReEncrypt } =
      await safeStorage.decryptStringAsync(encrypted);
    // The OS rotated its key: write the value again under the new one. Best effort.
    if (shouldReEncrypt) await set(name, result).catch(() => undefined);
    return result;
  };

  const read = async (name: string): Promise<SecretReading> => {
    const path = pathOf(name);
    if (!(await isAvailable())) throw new SecretStoreUnavailableError();

    let encrypted: Buffer;
    try {
      encrypted = await readFile(path);
    } catch (error) {
      // Only a file that is not there is a missing secret; one the disk refuses still exists.
      return {
        status:
          (error as NodeJS.ErrnoException).code === "ENOENT"
            ? "missing"
            : "unreadable",
      };
    }

    try {
      return { status: "found", value: await decrypt(name, encrypted) };
    } catch {
      return { status: "unreadable" };
    }
  };

  const get = async (name: string): Promise<string | null> => {
    const path = pathOf(name);
    if (!(await isAvailable())) return null;

    const encrypted = await readFile(path).catch(() => null);
    if (encrypted === null) return null;

    try {
      return await decrypt(name, encrypted);
    } catch {
      // Encrypted under a key this machine no longer has: the blob is useless, drop it.
      await remove(name).catch(() => undefined);
      return null;
    }
  };

  return { isAvailable, get, read, set, delete: remove };
};

export type { SecretReading, SecretStore, SecretStoreOptions, SecretVault };
export { SecretStoreUnavailableError };
export default createSecretStore;
