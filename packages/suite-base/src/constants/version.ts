// SPDX-License-Identifier: MPL-2.0

declare const DIGITALIS_VERSION: string | undefined;

/**
 * The only place that reads the version. The build puts this module next to the list of chunk
 * files (see runtimeChunk in rspackConfigs.ts), so that a new version leaves the other files as
 * they are.
 */
export const APP_VERSION = DIGITALIS_VERSION ?? "unknown";
