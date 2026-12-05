// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

/**
 * Player implementations, loaded when a source opens so none of them weigh on startup. Calling a
 * loader early doubles as a prefetch: the import in `initialize` then resolves from cache.
 */

import type * as IterablePlayerModules from "@digitalis/suite-base/dataSources/iterablePlayerModules";
import type FoxgloveWebSocketPlayer from "@digitalis/suite-base/players/FoxgloveWebSocketPlayer";
import type Ros1Player from "@digitalis/suite-base/players/Ros1Player";
import type RosbridgePlayer from "@digitalis/suite-base/players/RosbridgePlayer";
import type VelodynePlayer from "@digitalis/suite-base/players/VelodynePlayer";

export const loadIterablePlayer = async (): Promise<typeof IterablePlayerModules> =>
  await import("@digitalis/suite-base/dataSources/iterablePlayerModules");

export const loadFoxgloveWebSocketPlayer = async (): Promise<typeof FoxgloveWebSocketPlayer> =>
  (await import("@digitalis/suite-base/players/FoxgloveWebSocketPlayer")).default;

export const loadRosbridgePlayer = async (): Promise<typeof RosbridgePlayer> =>
  (await import("@digitalis/suite-base/players/RosbridgePlayer")).default;

export const loadRos1Player = async (): Promise<typeof Ros1Player> =>
  (await import("@digitalis/suite-base/players/Ros1Player")).default;

export const loadVelodynePlayer = async (): Promise<typeof VelodynePlayer> =>
  (await import("@digitalis/suite-base/players/VelodynePlayer")).default;
