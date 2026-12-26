// SPDX-License-Identifier: MPL-2.0

import { KeyboardShortcut } from "@digitalis/suite-base/util/keyboardShortcuts";

/** Display only: handled by Cytoscape in Graph and PanelContextMenu. */
export const TOPIC_GRAPH_SHORTCUTS = [
  { id: "topicGraph.pan", titleKey: "topicGraphPan", keys: [], mouse: [{ action: "drag" }] },
  { id: "topicGraph.zoom", titleKey: "topicGraphZoom", keys: [], mouse: [{ action: "scroll" }] },
  {
    id: "topicGraph.moveNode",
    titleKey: "topicGraphMoveNode",
    keys: [],
    mouse: [{ action: "drag" }],
  },
  {
    id: "topicGraph.menu",
    titleKey: "topicGraphMenu",
    keys: [],
    mouse: [{ action: "click", button: "right" }, { action: "long-press" }],
  },
] as const satisfies readonly KeyboardShortcut[];
