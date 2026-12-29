// SPDX-License-Identifier: MPL-2.0

import * as _ from "lodash-es";

/** Tells apart null, arrays, plain objects and each primitive type. */
const typeTag = (value: unknown): string => Object.prototype.toString.call(value);

/**
 * Fills a saved config (possibly from another version or edited by hand) with the defaults. A saved
 * value of another type than its default is replaced too, because panels can't read it.
 */
export function configWithDefaults<T extends object>(defaults: T, saved: unknown): T {
  const usable = _.omitBy(_.isPlainObject(saved) ? (saved as object) : {}, (value, key) => {
    const fallback = (defaults as Record<string, unknown>)[key];
    return fallback != undefined && !_.isUndefined(value) && typeTag(value) !== typeTag(fallback);
  });
  return { ...defaults, ...usable };
}
