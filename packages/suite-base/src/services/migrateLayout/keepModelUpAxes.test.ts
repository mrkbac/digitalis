// SPDX-License-Identifier: MPL-2.0

import { LayoutData } from "@digitalis/suite-base/context/CurrentLayoutContext/actions";

import { LAYOUT_VERSION, migratePanelsState } from "./migratePanelsState";

function migrate(configById: LayoutData["configById"], version?: number) {
  return migratePanelsState({
    layout: { direction: "row", children: Object.keys(configById).map((id) => ({ panels: [id] })) },
    configById,
    globalVariables: {},
    playbackConfig: { speed: 1 },
    version,
  }).configById;
}

const FORMER = { meshUpAxis: "y_up", ignoreColladaUpAxis: false };
const robot = { layers: { a: { layerId: "foxglove.Urdf" } } };
const marker = { topics: { "/markers": { visible: true } } };

describe("keepModelUpAxes", () => {
  it.each([undefined, 1, 4])("keeps how models stand in a layout of version %s", (version) => {
    const configById = { "3D!a": robot, "Image!b": marker };
    expect(migrate(configById, version)).toEqual({
      "3D!a": { ...robot, scene: FORMER },
      "Image!b": { ...marker, scene: FORMER },
    });
  });

  it("keeps what the user set", () => {
    const scene = { meshUpAxis: "z_up", labelScaleFactor: 2 };
    expect(migrate({ "3D!a": { ...robot, scene } }, 4)["3D!a"]!.scene).toEqual({
      ...scene,
      ignoreColladaUpAxis: false,
    });
  });

  it("leaves new layouts and panels without models alone", () => {
    expect(migrate({ "3D!a": robot }, LAYOUT_VERSION)["3D!a"]).toEqual(robot);
    const configById = {
      "3D!a": { layers: { a: { layerId: "foxglove.Grid" } }, topics: { "/a": { visible: false } } },
      "map!b": marker,
    };
    expect(migrate(configById, 4)).toEqual(configById);
  });
});
