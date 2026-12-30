// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import {
  IDataSourceFactory,
  DataSourceFactoryInitializeArgs,
} from "@digitalis/suite-base/context/PlayerSelectionContext";
import { validateFoxgloveUrl } from "@digitalis/suite-base/dataSources/constants";
import { loadFoxgloveWebSocketPlayer } from "@digitalis/suite-base/dataSources/playerModules";
import { Player } from "@digitalis/suite-base/players/types";

export default class FoxgloveWebSocketDataSourceFactory implements IDataSourceFactory {
  public id = "foxglove-websocket";
  public type: IDataSourceFactory["type"] = "connection";
  public displayName = "Foxglove WebSocket";
  public iconName: IDataSourceFactory["iconName"] = "Flow";

  public formConfig = {
    fields: [
      {
        id: "url",
        label: "WebSocket URL",
        defaultValue: "ws://localhost:8765",
        description:
          "Or https://host:port/#sha256=<certificate hash> for WebTransport, which keeps small topics flowing on weak links.",
        validate: validateFoxgloveUrl,
      },
    ],
  };

  public hidden?: boolean;
  public LiveDevices?: IDataSourceFactory["LiveDevices"];
  public prepareTransport?: IDataSourceFactory["prepareTransport"];
  public AccountMenuItems?: IDataSourceFactory["AccountMenuItems"];

  public constructor(
    options?: Pick<
      IDataSourceFactory,
      | "id"
      | "displayName"
      | "hidden"
      | "prepareTransport"
      | "prefetch"
      | "AccountMenuItems"
      | "LiveDevices"
    >,
  ) {
    if (options) {
      Object.assign(this, options);
    }
  }

  public prefetch = loadFoxgloveWebSocketPlayer;

  public async initialize(args: DataSourceFactoryInitializeArgs): Promise<Player | undefined> {
    const FoxgloveWebSocketPlayer = await loadFoxgloveWebSocketPlayer();
    const url = args.params?.url;
    if (!url) {
      return;
    }

    return new FoxgloveWebSocketPlayer({
      url,
      sourceId: this.id,
      transport: args.transport,
      // Set by the VS Code extension for a robot it reaches through the remote machine
      directHost: args.params?.directHost,
    });
  }
}
