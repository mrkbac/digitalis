// SPDX-License-Identifier: MPL-2.0

import * as _ from "lodash-es";

import { Immutable } from "@digitalis/suite";
import { GlobalVariables } from "@digitalis/suite-base/hooks/useGlobalVariables";
import { PanelConfig } from "@digitalis/suite-base/types/panels";

import { renameInExpression } from "./variableNames";

/**
 * Key injected into panel configs for settings that follow variables. The setting itself always
 * holds the plain value, so older versions, other apps and the panels never meet a formula.
 */
export const SETTING_EXPRESSIONS_CONFIG_KEY = "settingExpressions";

/** Topics may hold any printable character. */
export const pathKey = (path: readonly string[]): string => path.join("\0");

export type SettingExpression = {
  /** The field's path in the settings tree */
  path: readonly string[];
  /** e.g. `$decay / 2` */
  expression: string;
};

const NONE: readonly SettingExpression[] = [];

const isSettingExpression = (item: unknown): item is SettingExpression => {
  const { path, expression } = (item ?? {}) as Partial<SettingExpression>;
  return Array.isArray(path) && path.every(_.isString) && typeof expression === "string";
};

/** The config is from a layout file, so anything can be in it. */
export function settingExpressions(
  config: Immutable<PanelConfig> | undefined,
): readonly SettingExpression[] {
  const saved: unknown = config?.[SETTING_EXPRESSIONS_CONFIG_KEY];
  if (!Array.isArray(saved) || saved.length === 0) {
    return NONE;
  }
  return saved.every(isSettingExpression) ? saved : saved.filter(isSettingExpression);
}

export function findSettingExpression(
  expressions: readonly SettingExpression[],
  path: readonly string[],
): string | undefined {
  return expressions.find((item) => _.isEqual(item.path, path))?.expression;
}

/** Links the setting at `path`, or unlinks it without an `expression`. */
export function withSettingExpression(
  expressions: readonly SettingExpression[],
  path: readonly string[],
  expression: string | undefined,
): readonly SettingExpression[] {
  const others = expressions.filter((item) => !_.isEqual(item.path, path));
  return expression == undefined ? others : [...others, { path, expression }];
}

/** Where each item of `before` is in `after`; undefined if it was removed. */
function movedIndexes(before: readonly unknown[], after: readonly unknown[]) {
  const moved = new Map<number, number>();
  const taken = new Set<number>();
  const match = (isSame: (item: unknown, other: unknown) => boolean) => {
    before.forEach((item, index) => {
      if (moved.has(index)) {
        return;
      }
      const found = after.findIndex((other, i) => !taken.has(i) && isSame(item, other));
      if (found >= 0) {
        moved.set(index, found);
        taken.add(found);
      }
    });
  };
  // Panels keep the objects they don't change. Reordering may fill in a series' automatic color.
  const places = new Map(after.map((item, index) => [item, index]));
  before.forEach((item, index) => {
    const found = places.get(item);
    if (found != undefined && !taken.has(found)) {
      moved.set(index, found);
      taken.add(found);
    }
  });
  match(_.isEqual);
  match((item, other) => {
    const set = _.isPlainObject(item) ? _.omitBy(item as object, _.isUndefined) : {};
    return !_.isEmpty(set) && _.isMatch(other as object, set);
  });
  // What is left was edited in place, unless items are gone
  if (after.length >= before.length) {
    before.forEach((_item, index) => {
      if (!moved.has(index) && !taken.has(index)) {
        moved.set(index, index);
      }
    });
  }
  return moved;
}

/** `config` after the variable `from` got the name `to`; the same object if it doesn't use it. */
export function renameVariableInConfig(
  config: PanelConfig,
  names: { from: string; to: string },
  variables: GlobalVariables,
): PanelConfig {
  const expressions = settingExpressions(config);
  const renamed = expressions.map((item) => ({
    ...item,
    expression: renameInExpression(item.expression, names, variables),
  }));
  return _.isEqual(renamed, expressions)
    ? config
    : { ...config, [SETTING_EXPRESSIONS_CONFIG_KEY]: renamed };
}

/**
 * Keeps the expressions with their rows. Lists such as the series of a plot have paths like
 * `["paths", "0", "color"]`, which name another row once one is moved, added before it or removed.
 */
export function followListChanges(before: PanelConfig, after: PanelConfig): PanelConfig {
  const expressions = settingExpressions(after);
  if (expressions.length === 0) {
    return after;
  }
  const moves = new Map<string, Map<number, number>>();
  const followed = expressions.flatMap((item) => {
    const at = item.path.findIndex((key) => /^\d+$/.test(key));
    const listPath = item.path.slice(0, at);
    const listBefore: unknown = at > 0 ? _.get(before, listPath) : undefined;
    const listAfter: unknown = at > 0 ? _.get(after, listPath) : undefined;
    if (!Array.isArray(listBefore) || !Array.isArray(listAfter) || listBefore === listAfter) {
      return [item];
    }
    const listKey = pathKey(listPath);
    const moved = moves.get(listKey) ?? movedIndexes(listBefore, listAfter);
    moves.set(listKey, moved);
    const index = Number(item.path[at]);
    if (index >= listBefore.length) {
      return [item];
    }
    const next = moved.get(index);
    return next === index
      ? [item]
      : next == undefined
        ? []
        : [{ ...item, path: [...listPath, String(next), ...item.path.slice(at + 1)] }];
  });
  return _.isEqual(followed, expressions)
    ? after
    : { ...after, [SETTING_EXPRESSIONS_CONFIG_KEY]: followed };
}
