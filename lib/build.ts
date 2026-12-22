// The build entry (Node only, no Electron): what a program's electron-builder configuration,
// electron-vite configuration and `handijit-desktop` command read. One copy for every program.
export type { BuilderConfigOptions } from "./tooling/builder-config";
export { createBuilderConfig } from "./tooling/builder-config";
export type {
  DevtoolsSend,
  RunOptions,
  RunResult,
  System,
} from "./tooling/cli/system";
export { createNodeSystem } from "./tooling/cli/node-system";
export { runCli } from "./tooling/cli/run-cli";
export {
  ELECTRON_FUSES,
  EXPECTED_FUSE_STATES,
  wrongFuses,
} from "./tooling/fuses";
export type { Program, ProgramPackage, SmokeSettings } from "./tooling/program";
export { readProgram } from "./tooling/program";
export type { ProgramUrls } from "./shared/program-urls";
export { programUrls, updatePolicyUrl } from "./shared/program-urls";
export type {
  ChangelogEntry,
  ChannelFile,
  ChannelFileEntry,
  Checksums,
  ReleaseChannel,
  ReleaseRecord,
  UploadPlan,
  UploadStep,
  VersionCheck,
} from "./tooling/release-plan";
export {
  artifactName,
  channelFileText,
  channelOf,
  checkVersion,
  compareReleases,
  crossCheckChannelFiles,
  parseChangelog,
  parseChannelFile,
  planUpload,
  RELEASE_PLATFORMS,
  releaseFiles,
  releaseRecords,
  stagedChannelFile,
} from "./tooling/release-plan";
export type { BuildTarget } from "./tooling/target";
export { BUILD_TARGET_VARIABLE, resolveBuildTarget } from "./tooling/target";
