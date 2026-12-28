// SPDX-License-Identifier: MPL-2.0

/** How many letters are missing, extra, wrong or swapped with their neighbor between two words. */
function editDistance(a: string, b: string): number {
  let beforePrevious: number[] = [];
  let previous = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      const isSame = a[i - 1] === b[j - 1];
      let distance = Math.min(
        previous[j]! + 1,
        row[j - 1]! + 1,
        previous[j - 1]! + (isSame ? 0 : 1),
      );
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        distance = Math.min(distance, beforePrevious[j - 2]! + 1);
      }
      row.push(distance);
    }
    beforePrevious = previous;
    previous = row;
  }
  return previous[b.length]!;
}

const words = (name: string) =>
  name
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word !== "");

const digits = (text: string) => text.replace(/\D/g, "");

/** Typos between two names, or undefined if they are more likely different names. */
function typoCount(name: string, candidate: string): number | undefined {
  const [a, b] = [words(name), words(candidate)];
  if (a.join("") === b.join("")) {
    return 0;
  }
  if (a.length !== b.length) {
    return undefined;
  }
  let total = 0;
  for (const [i, word] of a.entries()) {
    const other = b[i]!;
    if (word === other) {
      continue;
    }
    const length = Math.max(word.length, other.length);
    // Short words (`x` and `y`, `min` and `max`), numbers and first letters tell names apart
    if (length < 4 || !word.startsWith(other.charAt(0)) || digits(word) !== digits(other)) {
      return undefined;
    }
    const distance = editDistance(word, other);
    if (distance > (length < 8 ? 1 : 2)) {
      return undefined;
    }
    total += distance;
  }
  return total <= 2 ? total : undefined;
}

/**
 * The one of `candidates` that `name` is most likely a typo of. Undefined when nothing is really
 * close, two are equally close, or `name` is one of them.
 */
export function closestName(name: string, candidates: Iterable<string>): string | undefined {
  let best: string | undefined;
  let bestCount = Infinity;
  for (const candidate of candidates) {
    if (candidate === name) {
      return undefined;
    }
    const count = typoCount(name, candidate);
    if (count != undefined && count <= bestCount) {
      best = count < bestCount ? candidate : undefined;
      bestCount = count;
    }
  }
  return best;
}
