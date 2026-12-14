/** The fuses of ELECTRON_APP section 12, flipped after packaging and before signing. */
const ELECTRON_FUSES = Object.freeze({
  runAsNode: false,
  enableCookieEncryption: true,
  enableNodeOptionsEnvironmentVariable: false,
  enableNodeCliInspectArguments: false,
  enableEmbeddedAsarIntegrityValidation: true,
  onlyLoadAppFromAsar: true,
  grantFileProtocolExtraPrivileges: false,
  loadBrowserProcessSpecificV8Snapshot: false,
});

/** How `@electron/fuses read` prints each fuse that must hold. */
const EXPECTED_FUSE_STATES = Object.freeze({
  RunAsNode: "Disabled",
  EnableCookieEncryption: "Enabled",
  EnableNodeOptionsEnvironmentVariable: "Disabled",
  EnableNodeCliInspectArguments: "Disabled",
  EnableEmbeddedAsarIntegrityValidation: "Enabled",
  OnlyLoadAppFromAsar: "Enabled",
  GrantFileProtocolExtraPrivileges: "Disabled",
} as const);

/** The fuses the read-back output does not show in their expected state (`"X not Enabled"`). */
const wrongFuses = (output: string): string[] =>
  Object.entries(EXPECTED_FUSE_STATES)
    .filter(([fuse, state]) => !new RegExp(`${fuse} is ${state}`).test(output))
    .map(([fuse, state]) => `${fuse} not ${state}`);

export { ELECTRON_FUSES, EXPECTED_FUSE_STATES, wrongFuses };
