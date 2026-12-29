// SPDX-License-Identifier: MPL-2.0

const path = require("node:path");

/** Short names for files, with as many of their folders as it takes to tell them apart. */
function uniqueNames(files, separator = path.sep) {
  const parts = files.map((file) => file.split(separator));
  const depth = Math.max(0, ...parts.map(({ length }) => length));
  for (let count = 1; count < depth; count++) {
    const names = parts.map((folders) => folders.slice(-count).join("/"));
    if (new Set(names).size === names.length) {
      return names;
    }
  }
  return files;
}

module.exports = { uniqueNames };
