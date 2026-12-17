/**
 * Chromium's switch for tests that must not reach the operating system's key store. With it
 * `createSecretStore` keeps secrets in this process's memory and never calls `safeStorage`, so a
 * smoke test never reads or creates an item in the user's login keychain (macOS), credential
 * vault (Windows) or keyring (Linux). Nothing is written to disk, so the switch exposes nothing.
 */
const MOCK_KEYCHAIN_SWITCH = "use-mock-keychain";

export default MOCK_KEYCHAIN_SWITCH;
