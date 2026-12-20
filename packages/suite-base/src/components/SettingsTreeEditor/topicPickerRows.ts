// SPDX-License-Identifier: MPL-2.0

import { buildTopicNameTree, TopicNameTreeEntry } from "./topicNameTree";

type PickerOption = { readonly label: string; readonly value?: string };

/** A row of a topic picker's list: an option, or a namespace that groups the topics below it. */
export type TopicPickerRow<O extends PickerOption> =
  | {
      type: "option";
      option: O;
      /** The topic's name below its namespace, or the whole label of an option that isn't a topic. */
      text: string;
      depth: number;
      /** Keys of the namespaces this row sits in, outermost first. */
      namespaces: readonly string[];
    }
  | { type: "namespace"; key: string; text: string; depth: number; namespaces: readonly string[] };

/** Whether every word of the query is in the label, in any order and case. */
export function matchesQuery(label: string, words: readonly string[]): boolean {
  const lower = label.toLowerCase();
  return words.every((word) => lower.includes(word));
}

/**
 * Lays out topic options as the 3D panel's topic tree does: namespaces shared by several topics
 * become rows of their own, with each topic below by the rest of its name. Options that aren't
 * topics, such as "None", come first.
 */
export function buildTopicPickerRows<O extends PickerOption>(
  options: readonly O[],
): TopicPickerRow<O>[] {
  const rows: TopicPickerRow<O>[] = [];
  const topics: [string, { label: string; option: O }][] = [];
  for (const option of options) {
    if (option.value == undefined) {
      rows.push({ type: "option", option, text: option.label, depth: 0, namespaces: [] });
    } else {
      topics.push([option.value, { label: option.label, option }]);
    }
  }

  const visit = (
    entries: readonly TopicNameTreeEntry<{ label: string; option: O }>[],
    namespaces: readonly string[],
  ) => {
    for (const entry of entries) {
      if (entry.type === "topic") {
        rows.push({
          type: "option",
          option: entry.settings.option,
          text: entry.label,
          depth: namespaces.length,
          namespaces,
        });
      } else {
        rows.push({
          type: "namespace",
          key: entry.key,
          text: entry.label,
          depth: namespaces.length,
          namespaces,
        });
        visit(entry.children, [...namespaces, entry.key]);
      }
    }
  };
  visit(buildTopicNameTree(topics, topics), []);
  return rows;
}

/**
 * The rows to show. Without a query, rows inside a collapsed namespace are hidden. With one, only
 * matching options are shown, with the namespaces they sit in.
 */
export function filterTopicPickerRows<O extends PickerOption>(
  rows: readonly TopicPickerRow<O>[],
  query: string,
  collapsed: ReadonlySet<string>,
): TopicPickerRow<O>[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) {
    return rows.filter((row) => !row.namespaces.some((key) => collapsed.has(key)));
  }
  const openNamespaces = new Set<string>();
  const matching = new Set<TopicPickerRow<O>>();
  for (const row of rows) {
    if (row.type === "option" && matchesQuery(row.option.label, words)) {
      matching.add(row);
      for (const key of row.namespaces) {
        openNamespaces.add(key);
      }
    }
  }
  return rows.filter((row) =>
    row.type === "namespace" ? openNamespaces.has(row.key) : matching.has(row),
  );
}
