// SPDX-License-Identifier: MPL-2.0

const isVowel = (char: string) => "aeiou".includes(char);

/**
 * How many letters are missing, extra, wrong or swapped with their neighbor between two words. A
 * wrong vowel is a likely typo, another wrong letter tells names apart (`posx1`, `wheelfl`): 2.
 */
function editDistance(a: string, b: string): number {
  let beforePrevious: number[] = [];
  let previous = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      const [charA, charB] = [a[i - 1]!, b[j - 1]!];
      const wrong = charA === charB ? 0 : isVowel(charA) && isVowel(charB) ? 1 : 2;
      let distance = Math.min(previous[j]! + 1, row[j - 1]! + 1, previous[j - 1]! + wrong);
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

const MAX_TYPOS = 2;

const words = (name: string) =>
  name
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word !== "");

const numbers = (text: string) => (text.match(/\d+/g) ?? []).join(" ");

const digits = (text: string) => text.replace(/\D/g, "");

const isDigit = (code: number) => code >= 48 && code <= 57;
const isLetter = (code: number) =>
  (code >= 97 && code <= 122) || (code >= 65 && code <= 90) || code > 127;

const letterCount = (name: string) =>
  Array.from(name, (char) => char.charCodeAt(0)).filter(isLetter).length;

/**
 * Whether `candidate` has the digits in `nameDigits` and about as many letters. Rejects most names
 * without splitting them into words, as there can be thousands at each key press.
 */
function mayBeTypo(nameDigits: string, nameLetters: number, candidate: string): boolean {
  let digitCount = 0;
  let letters = 0;
  for (let i = 0; i < candidate.length; i++) {
    const code = candidate.charCodeAt(i);
    if (isDigit(code)) {
      if (code !== nameDigits.charCodeAt(digitCount++)) {
        return false;
      }
    } else if (isLetter(code)) {
      letters++;
    }
  }
  return digitCount === nameDigits.length && Math.abs(letters - nameLetters) <= MAX_TYPOS;
}

/** Typos between the words of a name and `candidate`, or undefined if they are more likely different names. */
function typoCount(name: string, a: readonly string[], candidate: string): number | undefined {
  const b = words(candidate);
  if (a.join("") === b.join("")) {
    // `v1_0` is not `v10`
    return numbers(name) === numbers(candidate) ? 0 : undefined;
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
    if (length < 4 || !word.startsWith(other.charAt(0)) || numbers(word) !== numbers(other)) {
      return undefined;
    }
    if (editDistance(word, other) > 1) {
      return undefined;
    }
    total++;
  }
  return total <= MAX_TYPOS ? total : undefined;
}

/**
 * The one of `candidates` that `name` is most likely a typo of. Undefined when nothing is really
 * close, two are equally close, `name` is one of them, or it is the start of another one.
 */
export function closestName(name: string, candidates: Iterable<string>): string | undefined {
  let best: string | undefined;
  let bestCount = Infinity;
  let isUnfinished = false;
  const nameWords = words(name);
  const nameDigits = digits(name);
  const nameLetters = letterCount(name);
  for (const candidate of candidates) {
    if (candidate === name) {
      return undefined;
    }
    isUnfinished ||= candidate.startsWith(name);
    const count = mayBeTypo(nameDigits, nameLetters, candidate)
      ? typoCount(name, nameWords, candidate)
      : undefined;
    if (count != undefined && count <= bestCount) {
      best = count < bestCount ? candidate : undefined;
      bestCount = count;
    }
  }
  // `velocity_` may become `velocity_x`, so it isn't a typo of `velocity`
  return isUnfinished && best?.startsWith(name) !== true ? undefined : best;
}
