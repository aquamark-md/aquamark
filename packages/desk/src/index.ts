// SPDX-License-Identifier: MIT
/**
 * `@aquamark/desk`: a small web app for reviewing a folder of AquaMark
 * documents. This entry exports the storage contract the app is built on and
 * the policy every backend shares.
 */
export { StorageError, isStorageError, type Entry, type FileData, type Stat, type Storage, type StorageErrorCode } from "./storage/types.js";
export { LIMITS, IMAGE_TYPES, cleanPath, imageType, isHiddenName, isMarkdownName, mayRead, mayWrite, readablePath, sizeLimit, versionOf, writablePath } from "./shared/policy.js";
