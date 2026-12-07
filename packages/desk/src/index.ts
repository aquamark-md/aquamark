// SPDX-License-Identifier: MIT
/**
 * `@aquamark/desk`: a small web app for reviewing a folder of AquaMark
 * documents. The `aquamark-desk` command starts it; this entry exports the
 * server, the storage contract the app is built on, and the policy every
 * backend shares.
 */
export { startDesk, APP_POLICY, type Desk, type DeskOptions } from "./server/server.js";
export { nodeStorage, type NodeStorage } from "./server/node-storage.js";
export { StorageError, isStorageError, type Entry, type FileData, type Stat, type Storage, type StorageErrorCode } from "./storage/types.js";
export { LIMITS, IMAGE_TYPES, cleanPath, imageType, isHiddenName, isMarkdownName, mayRead, mayWrite, readablePath, sizeLimit, versionOf, writablePath } from "./shared/policy.js";
