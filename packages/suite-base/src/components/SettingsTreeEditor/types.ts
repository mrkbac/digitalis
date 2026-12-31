// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import type * as Foxglove from "@foxglove/extension";
import { Immutable } from "immer";
import { ReactNode } from "react";

import {
  SettingsIcon,
  SettingsTree,
  SettingsTreeAction,
  SettingsTreeField,
  SettingsTreeFieldMessagePath,
  SettingsTreeFieldSelectString,
  SettingsTreeFieldValue,
  SettingsTreeNode,
  SettingsTreeNodeActionDivider,
} from "@digitalis/suite";
import type { TopicListSettings } from "@digitalis/suite-base/panels/shared/topicList";

import { TopicVisibility } from "./topicNameTree";

// The editor renders trees from both Lichtblick and Foxglove extensions. These "Editor" types are
// the union of both settings tree APIs. They stay internal: `@digitalis/suite` matches upstream.

export type EditorSettingsIcon = SettingsIcon | Foxglove.SettingsIcon;

type MessagePathFieldExtras = {
  /** Only suggest paths from these topics in autocomplete. */
  validTopics?: readonly string[];
  /** Same as `supportsMathModifiers`. */
  supportsMessagePathFunctions?: boolean;
  /** Allow time-series functions like @delta or @derivative. Defaults to false. */
  supportsTimeSeriesMessagePathFunctions?: boolean;
  /** Accept a plain number too, e.g. for a reference line. Defaults to false. */
  supportsNumbers?: boolean;
  /** The value is only the filters of a path, like `{z<2}`, for points with these fields. Empty while they are not known. */
  pointFields?: readonly string[];
  /** With `pointFields`: the topic of the points, which the value can name */
  pointTopic?: string;
  /** With `pointFields`: the value is computed fields like `far = @norm` instead of filters */
  isComputedPointFields?: boolean;
  /** For a point filter: the frames that `@in("map")` can name */
  frames?: readonly string[];
};

export type EditorSettingsTreeFieldMessagePath = SettingsTreeFieldMessagePath &
  MessagePathFieldExtras;

/** A string select that also accepts typed values; set it with `topicSelectField`. */
export type EditorSettingsTreeFieldCustomSelect = SettingsTreeFieldSelectString & {
  allowCustomValue: true;
};

/**
 * Built-in panels: an option of a select that stands for a color scale. The menu draws `colors`,
 * evenly spaced CSS colors from the low to the high value, as a bar under the label.
 */
export type ColorScaleOption<V extends string> = {
  label: string;
  value: V;
  colors: readonly string[];
};

export type EditorSettingsTreeFieldValue =
  | Exclude<SettingsTreeFieldValue, { input: "messagepath" }>
  | EditorSettingsTreeFieldMessagePath
  | EditorSettingsTreeFieldCustomSelect
  | Extract<Foxglove.SettingsTreeFieldValue, { input: "multiline-string" }>;

export type EditorSettingsTreeField = EditorSettingsTreeFieldValue &
  Pick<SettingsTreeField, "disabled" | "help" | "label" | "readonly" | "error" | "tooltip"> & {
    /** Small text shown under the input. */
    caption?: string;
    /** Shown like `error` in warning colour; hidden while `error` is set. */
    warning?: string;
  };

export type EditorSettingsTreeNodeActionItem = Omit<Foxglove.SettingsTreeNodeActionItem, "icon"> & {
  icon?: EditorSettingsIcon;
};

export type EditorSettingsTreeNodeAction =
  | EditorSettingsTreeNodeActionItem
  | SettingsTreeNodeActionDivider;

export type EditorSettingsTreeNode = Omit<
  SettingsTreeNode,
  "actions" | "children" | "fields" | "icon"
> &
  TopicListSettings &
  Pick<Foxglove.SettingsTreeNode, "warning" | "color" | "help" | "drag" | "childrenReorderable"> & {
    actions?: EditorSettingsTreeNodeAction[];
    children?: EditorSettingsTreeNodes;
    fields?: Record<string, undefined | EditorSettingsTreeField>;
    icon?: EditorSettingsIcon;
  };

export type EditorSettingsTreeNodes = Record<string, undefined | EditorSettingsTreeNode>;

export type EditorSettingsTreeAction = SettingsTreeAction | Foxglove.SettingsTreeAction;

export type EditorSettingsTree = Omit<SettingsTree, "nodes" | "actionHandler"> & {
  actionHandler: (action: EditorSettingsTreeAction) => void;
  nodes: EditorSettingsTreeNodes;
};

/** Built-in panels only: a message path field that may also allow time-series functions. */
export type BuiltinSettingsTreeFieldMessagePath = SettingsTreeField & MessagePathFieldExtras;

/** Widens a built-in message path field to the extension API type without dropping its extra props. */
export function builtinMessagePathField<
  F extends BuiltinSettingsTreeFieldMessagePath & { input: "messagepath" },
>(field: F): F {
  return field;
}

/** Built-in panels: filters like in a message path, or computed fields, see `pointFields`. */
export function pointFilterField<
  F extends SettingsTreeFieldMessagePath & {
    pointFields: readonly string[];
    pointTopic?: string;
    isComputedPointFields?: boolean;
    frames?: readonly string[];
  },
>(field: F): F {
  return field;
}

/**
 * Built-in panels: a topic select the user can search and type any topic into, including one that
 * isn't publishing yet. Use it for every field that picks a topic.
 */
export function topicSelectField<F extends SettingsTreeFieldSelectString>(
  field: F,
): F & { allowCustomValue: true } {
  return { ...field, allowCustomValue: true };
}

export type NodeActionsMenuProps = {
  actions: readonly EditorSettingsTreeNodeAction[];
  onSelectAction: (actionId: string) => void;
};

/** Set on a child of a `childrenReorderable` parent. */
export type ChildReorderContext = {
  /** Path of the parent node. */
  parentPath: readonly string[];
  /** Parents sharing a group accept children dragged from each other. */
  group: string | undefined;
  /** Keys of the parent's reorderable children, in order (unfiltered). */
  siblingKeys: readonly string[];
  /** False while a filter hides some children, so drags never act on a partial list. */
  dragEnabled: boolean;
};

export type NodeEditorProps = {
  actionHandler: (action: EditorSettingsTreeAction) => void;
  defaultOpen?: boolean;
  filter?: string;
  focusedPath?: readonly string[];
  path: readonly string[];
  settings?: Immutable<EditorSettingsTreeNode>;
  unfilteredSettings?: Immutable<EditorSettingsTreeNode>;
  reorderContext?: ChildReorderContext;
  displayLabel?: string;
  /** The label is a topic name, or one namespace of it, and is drawn with colored segments. */
  isTopic?: boolean;
  indent?: number;
  topicNamespace?: {
    topics: readonly TopicVisibility[];
    children: ReactNode;
    /** Opens the namespace whenever this key changes; undefined leaves it as the user set it. */
    expandKey?: string;
  };
};

export type SelectVisibilityFilterValue = "all" | "visible" | "invisible";

export type FieldEditorProps = {
  actionHandler: (action: EditorSettingsTreeAction) => void;
  field: Immutable<EditorSettingsTreeField>;
  path: readonly string[];
  indent?: number;
};

export type SettingsTreeEditorProps = {
  variant: "panel" | "log";
  settings: Immutable<SettingsTree>;
};

export type DragItem = {
  path: readonly string[];
};

export type NodeEditorState = {
  editing: boolean;
  open: boolean;
  textFilter: string;
  visibilityFilter: SelectVisibilityFilterValue;
  topicTree: boolean;
  topicQuickFilter?: string;
  /** The `expandKey` this namespace was last opened for. */
  expandKey?: string;
};
