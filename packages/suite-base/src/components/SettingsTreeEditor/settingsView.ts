// SPDX-License-Identifier: MPL-2.0

import { createContext } from "react";

import { Immutable } from "@digitalis/suite";

import { EditorSettingsTreeNodes, NodeEditorState } from "./types";

type Path = readonly string[];

/** What the user did to a node: whether it is unfolded, and the filters of its list. */
type NodeView = Omit<NodeEditorState, "editing">;

/**
 * How the user left a panel's settings. Kept in memory while other settings show, so it survives
 * switching panels but not a reload. Never part of the layout.
 */
export type SettingsView = {
  filterText: string;
  /** Only nodes that differ from how they show at first. */
  nodes: Map<string, { path: Path; state: NodeView }>;
  scrollTop: number;
  /** The tree's `focusedPath` when the user left. It was scrolled to already; a new one wins. */
  seenFocus: Path | undefined;
};

/** Drops the views used longest ago, as closed panels never say that they won't come back. */
const MAX_VIEWS = 100;
const viewsByOwner = new WeakMap<WeakKey, Map<string, SettingsView>>();

/**
 * The view for `key`, usually a panel id. `owner` is the workspace's panel selection: a guide demo
 * has its own, new each time it starts over, though its panel ids are always the same.
 */
export function getSettingsView(owner: WeakKey, key: string): SettingsView {
  const views = viewsByOwner.get(owner) ?? new Map<string, SettingsView>();
  viewsByOwner.set(owner, views);
  const view = views.get(key) ?? {
    filterText: "",
    nodes: new Map(),
    scrollTop: 0,
    seenFocus: undefined,
  };
  views.delete(key);
  views.set(key, view);
  const [oldest] = views.keys();
  if (views.size > MAX_VIEWS && oldest != undefined) {
    views.delete(oldest);
  }
  return view;
}

/** The view of the tree being edited. */
export const SettingsViewContext = createContext<SettingsView | undefined>(undefined);

const nodeKey = (path: Path) => path.join("\0");

export function savedNodeState(
  view: SettingsView | undefined,
  path: Path,
): Partial<NodeView> | undefined {
  return view?.nodes.get(nodeKey(path))?.state;
}

export function saveNodeState(
  view: SettingsView,
  path: Path,
  { open, textFilter, visibilityFilter, topicTree, topicQuickFilter, expandKey }: NodeEditorState,
  { defaultOpen }: { defaultOpen: boolean },
): void {
  const isAsAtFirst =
    open === defaultOpen &&
    textFilter === "" &&
    visibilityFilter === "all" &&
    !topicTree &&
    topicQuickFilter == undefined &&
    expandKey == undefined;
  if (isAsAtFirst) {
    view.nodes.delete(nodeKey(path));
  } else {
    view.nodes.set(nodeKey(path), {
      path,
      state: { open, textFilter, visibilityFilter, topicTree, topicQuickFilter, expandKey },
    });
  }
}

function hasNode(nodes: Immutable<EditorSettingsTreeNodes>, path: Path): boolean {
  let children: Immutable<EditorSettingsTreeNodes> | undefined = nodes;
  for (const key of path) {
    const node: Immutable<EditorSettingsTreeNodes>[string] = children?.[key];
    if (node == undefined) {
      return false;
    }
    children = node.children;
  }
  return true;
}

/** A node added later under the path of a removed one (such as a plot's next series) starts anew. */
export function forgetRemovedNodes(
  view: SettingsView,
  before: Immutable<EditorSettingsTreeNodes>,
  after: Immutable<EditorSettingsTreeNodes>,
): void {
  for (const [key, { path }] of view.nodes) {
    if (!hasNode(after, path) && hasNode(before, path)) {
      view.nodes.delete(key);
    }
  }
}

/**
 * Scrolls `scroller` to where the view was left. Its content may still be filling up: until that is
 * tall enough, this tries again as it grows, unless the user scrolls or clicks.
 */
export function restoreScroll(
  view: SettingsView,
  scroller: HTMLElement,
  content: HTMLElement,
): { cancel: () => void; isPending: () => boolean } {
  let pending = true;
  const observer = new ResizeObserver(() => {
    restore();
  });
  const userEvents = ["wheel", "touchmove", "pointerdown", "keydown"] as const;
  const cancel = () => {
    pending = false;
    observer.disconnect();
    for (const name of userEvents) {
      scroller.removeEventListener(name, cancel);
    }
  };
  const restore = () => {
    scroller.scrollTop = view.scrollTop;
    // Browsers round to device pixels
    if (scroller.scrollTop >= view.scrollTop - 1) {
      cancel();
    }
  };
  restore();
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- restore() may cancel
  if (pending) {
    observer.observe(content);
    for (const name of userEvents) {
      scroller.addEventListener(name, cancel, { passive: true });
    }
  }
  return { cancel, isPending: () => pending };
}
