// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import Cytoscape from "cytoscape";
import CytoscapeDagre from "cytoscape-dagre";
import { RefObject, useEffect, useRef } from "react";

import { Theme, useTheme } from "@digitalis/theme";

Cytoscape.use(CytoscapeDagre); // eslint-disable-line react-hooks/rules-of-hooks -- Cytoscape plugin registration, not a React hook
Cytoscape.warnings(false);

const DAG_LAYOUT = {
  name: "dagre",
  fit: false,
  nodesep: 12,
  ranksep: 64,
  rankDir: "LR",
  ranker: "longest-path",
};

/** Sharp enough to read the labels when zoomed in */
const IMAGE_SCALE = 3;
/** Phones can't draw a larger canvas */
const MAX_IMAGE_PX = 4096;

export const LABEL_MAX_WIDTH = 200;
/** Topics get more room, since the end of a path tells them apart. */
export const TOPIC_MAX_WIDTH = 320;

/** The kinds of nodes are data, so they have the same hue in both themes. */
const KIND_COLOR = { node: "#3f94e8", topic: "#a98bc4", service: "#e5637c" };

function createStylesheet(theme: Theme): Cytoscape.StylesheetStyle[] {
  const label: Cytoscape.Css.Node = {
    content: "data(label)",
    "font-family": theme.typography.fontFamily,
    "font-size": "16px",
    color: theme.palette.text.primary,
  };
  const box: Cytoscape.Css.Node = {
    ...label,
    shape: "round-rectangle",
    height: "20px",
    "background-color": theme.palette.background.paper,
    "border-width": "1.5px",
    padding: "6px",
    "text-max-width": `${LABEL_MAX_WIDTH}px`,
    "text-wrap": "ellipsis",
    "text-valign": "center",
    "text-halign": "center",
  };
  return [
    {
      selector: "edge",
      style: {
        "target-arrow-shape": "triangle",
        "line-color": theme.palette.text.disabled,
        "target-arrow-color": theme.palette.text.disabled,
        "curve-style": "bezier",
        width: 1.5,
      },
    },
    { selector: 'node[type="node"]', style: { ...box, "border-color": KIND_COLOR.node } },
    {
      selector: 'node[type="topic"]',
      style: {
        ...box,
        // Fully round and tinted, so that topics stand out from the square nodes and services
        "corner-radius": "16px",
        "background-color": KIND_COLOR.topic,
        "background-opacity": 0.18,
        "border-color": KIND_COLOR.topic,
        "text-max-width": `${TOPIC_MAX_WIDTH}px`,
      },
    },
    { selector: 'node[type="service"]', style: { ...box, "border-color": KIND_COLOR.service } },
  ];
}

export interface GraphMutation {
  fit: () => void;
  resetUserPanZoom: () => void;
  /** The node, topic or service at a position on the page. */
  labelAt: (clientX: number, clientY: number) => string | undefined;
  /** The whole graph as a PNG, also what is panned out of view. */
  toPng: (background: string) => Promise<Blob>;
}

type Props = {
  elements: cytoscape.ElementDefinition[];
  rankDir: string;
  graphRef: RefObject<GraphMutation | undefined>;
};

/** Shows the whole graph, but never larger than its labels are meant to be. */
function fitGraph(cy: Cytoscape.Core): void {
  cy.fit(undefined, 16);
  if (cy.zoom() > 1) {
    cy.zoom(1);
    cy.center();
  }
}

export default function Graph(props: Props): React.JSX.Element {
  const cy = useRef<Cytoscape.Core>(undefined);
  const graphRef = useRef<HTMLDivElement>(null);

  // indicates that a user has manually panned/zoomed the viewport
  // we avoid performing actions like automatic fit when this happens.
  const userPanZoom = useRef<boolean>(false);

  useEffect(() => {
    const container = graphRef.current;
    if (!container) {
      throw new Error("Graph ref must be available on first render");
    }

    const core = Cytoscape({
      container,
      zoom: 0.7,
    });
    cy.current = core;

    core.on("viewport", () => {
      userPanZoom.current = true;
    });

    props.graphRef.current = {
      fit: () => {
        if (cy.current) {
          fitGraph(cy.current);
        }
        userPanZoom.current = false;
      },
      resetUserPanZoom: () => {
        userPanZoom.current = false;
      },
      labelAt: (clientX, clientY) => {
        const { left, top } = container.getBoundingClientRect();
        const x = clientX - left;
        const y = clientY - top;
        const pressed = core.nodes().filter((node) => {
          const { x1, x2, y1, y2 } = node.renderedBoundingBox({ includeLabels: true });
          return x1 <= x && x <= x2 && y1 <= y && y <= y2;
        });
        // The last one is drawn on top
        return pressed.nonempty() ? (pressed.last().data("label") as string) : undefined;
      },
      toPng: async (background) => {
        const { w, h } = core.elements().boundingBox();
        return await core.png({
          output: "blob-promise",
          full: true,
          bg: background,
          // Unlike `scale`, these are not multiplied by the pixel ratio of the screen
          maxWidth: Math.min(w * IMAGE_SCALE, MAX_IMAGE_PX),
          maxHeight: Math.min(h * IMAGE_SCALE, MAX_IMAGE_PX),
        });
      },
    };

    return () => {
      cy.current?.destroy();
    };
  }, [props.graphRef]);

  const theme = useTheme();
  useEffect(() => {
    cy.current?.style(createStylesheet(theme));
  }, [theme]);

  const { elements, rankDir } = props;
  useEffect(() => {
    if (!cy.current) {
      return;
    }

    cy.current.batch(() => {
      cy.current?.elements().remove();
      cy.current?.add(elements);
      cy.current
        ?.elements()
        .makeLayout({ ...DAG_LAYOUT, rankDir } as unknown as Cytoscape.LayoutOptions)
        .run();
    });

    if (!userPanZoom.current) {
      fitGraph(cy.current);
      userPanZoom.current = false;
    }
  }, [elements, rankDir]);

  return <div ref={graphRef} style={{ width: "100%", height: "100%" }} />;
}
