// SPDX-License-Identifier: MPL-2.0

import type { PanelDemo } from "@digitalis/suite-base/components/PanelDocs/PanelDocs";
import { PLAYER_CAPABILITIES } from "@digitalis/suite-base/players/constants";

import type { Config } from "./types";

const SERVICE = "/set_bool";

const config: Config = {
  serviceName: SERVICE,
  requestPayload: JSON.stringify({ data: true }, undefined, 2),
};

const demo: PanelDemo = {
  caption: `A pretend connection with one service, ${SERVICE}, that answers after 0.3 s.`,
  fixture: {
    datatypes: new Map([
      ["std_srvs/SetBool_Request", { definitions: [{ name: "data", type: "bool" }] }],
    ]),
    capabilities: [PLAYER_CAPABILITIES.callServices],
    callService: async (service, request) => {
      if (service !== SERVICE) {
        throw new Error(`Service "${service}" does not exist`);
      }
      await new Promise((resolve) => setTimeout(resolve, 300));
      const on = (request as { data?: unknown }).data === true;
      return { success: true, message: on ? "Enabled" : "Disabled" };
    },
  },
  config,
};
export default demo;
