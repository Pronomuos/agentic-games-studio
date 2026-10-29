export { detectDeployKind, packageBuild, packageFromVirtualFiles, packageSourceDir, type VirtualFile } from "./archive.js";
export {
  defaultDeviceName,
  disconnect,
  getCredentials,
  listGames,
  deleteGame,
  updateGame,
  publishGameDraft,
  checkGamePreview,
} from "./client.js";
export { loginWithDeviceGrant, logout } from "./login.js";
export { whoami, fetchAccount } from "./whoami.js";
export type { CreatorGame, GameMetadata } from "./client.js";
export { uploadGame, publishStatus } from "./publishing.js";
export type { ProjectSettings, PublishGameInput, PublishStatus } from "./publishing.js";

export { getGameDraft } from "./client.js";

export { inspectProject } from "./inspect.js";

export { gameLogs } from "./client.js";
