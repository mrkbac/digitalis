// SPDX-License-Identifier: MPL-2.0

import * as _ from "lodash-es";

import { LayoutData } from "@digitalis/suite-base/context/CurrentLayoutContext/actions";
import { PanelConfig } from "@digitalis/suite-base/types/panels";
import { getPanelTypeFromId } from "@digitalis/suite-base/util/layout";

type ConfigById = LayoutData["configById"];

/** A URDF layer, or a topic that is on: robots, markers and scene entities can bring models */
function mayShowModels({ layers, topics }: PanelConfig): boolean {
  return (
    _.some(layers as PanelConfig, { layerId: "foxglove.Urdf" }) ||
    _.some(topics as PanelConfig, { visible: true })
  );
}

/**
 * Before version 5, and in Foxglove, STL and OBJ models without a setting are Y-up, and COLLADA
 * models stand as their file says. Now they stand as in RViz. Writes the former defaults into the
 * panels that may show models, so that none turns in a layout that somebody set up.
 */
export function keepModelUpAxes(configById: ConfigById): ConfigById {
  return _.mapValues(configById, (config, id) =>
    _.isPlainObject(config) &&
    ["3D", "Image"].includes(getPanelTypeFromId(id)) &&
    mayShowModels(config)
      ? {
          ...config,
          scene: {
            meshUpAxis: "y_up",
            ignoreColladaUpAxis: false,
            ...(config.scene as PanelConfig | undefined),
          },
        }
      : config,
  );
}
