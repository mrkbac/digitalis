// SPDX-License-Identifier: MPL-2.0

import { Schemas } from "@digitalis/suite-base/api/organization/client";

export type CrashReport = Schemas["CrashReport"];

/**
 * What React caught in an error boundary, what it recovered from by rendering again, an uncaught
 * error, or a rejected promise nobody handled.
 */
export type CrashSource = "render" | "recovered" | "error" | "rejection";

const MAX_FRAMES = 20;

/**
 * Names the browser gives its own errors. Any other name is reported as "Error": our code, an
 * extension or a user script can put anything there.
 */
const ERROR_NAMES = new Set([
  "AggregateError",
  "CompileError",
  "DataCloneError",
  "EvalError",
  "InvalidStateError",
  "LinkError",
  "NetworkError",
  "NotAllowedError",
  "NotFoundError",
  "NotReadableError",
  "NotSupportedError",
  "OperationError",
  "QuotaExceededError",
  "RangeError",
  "ReferenceError",
  "RuntimeError",
  "SecurityError",
  "SyntaxError",
  "TimeoutError",
  "TypeError",
  "URIError",
  "UnknownError",
]);

/**
 * Error messages often quote data (`"/some/topic" is not a function`), so they are never sent. A
 * message only picks one of these fixed words. First match wins.
 */
const REASONS: [RegExp, string][] = [
  [/^Cannot (read|set) properties of undefined|^undefined is not an object/, "undefined-value"],
  [/^Cannot (read|set) properties of null|^null is not an object/, "null-value"],
  [/is not a function/, "not-a-function"],
  [/is not a constructor/, "not-a-constructor"],
  [/is not iterable/, "not-iterable"],
  [/ is undefined$/, "undefined-value"],
  [/ is null$/, "null-value"],
  [/ is not defined$|^Can't find variable/, "not-defined"],
  [/before initialization/, "used-before-initialization"],
  [/Maximum call stack size exceeded|too much recursion/, "stack-overflow"],
  [/allocation failed|out of memory/i, "out-of-memory"],
  [/^Invalid (typed )?array length/i, "invalid-length"],
  [/outside the bounds|out of bounds/, "out-of-bounds"],
  [/in JSON|JSON\.parse|JSON Parse/, "invalid-json"],
  [/^Loading (CSS )?chunk .+ failed/, "chunk-not-loaded"],
  [/^Failed to fetch|^Load failed|^NetworkError when/, "network"],
];

/**
 * The end of a stack line in any browser: origin, chunk name and content hash of a file, line and
 * column. The address starts where the browser put it, not inside another one (`blob:https://…`).
 */
const FRAME =
  /(?:^|[\s(@])(https?:\/\/[^/\s()@]+)\/(?:[\w-]+\/)*(?:([\w-]+)\.)?([0-9a-f]{16}\.js:\d{1,7}:\d{1,8})\)?$/;

/**
 * Names of the build's chunks (see `webpackChunkName` and entrypoint.tsx), or their numbers. A file
 * with any other name is reported by its hash alone: a stack can be made up, but dropping the place
 * would hide every crash in a chunk that is missing here.
 */
const CHUNK_NAME = /^(main|startup-app|startup-webroot|mcap-source-worker|\d{1,5})$/;

function reasonOf(message: string): string {
  // React replaces its messages in production builds; the number says which one it was
  const reactError = /^Minified React error #(\d{1,3});/.exec(message);
  return reactError
    ? `react-${reactError[1]}`
    : (REASONS.find(([pattern]) => pattern.test(message))?.[1] ?? "other");
}

/**
 * Where in our own build files the error happened. Lines from anywhere else (extensions, user
 * scripts, browser extensions) are dropped, and so are function names: a function can be named
 * after a computed key, such as a topic.
 */
function framesOf(error: Error): string[] {
  // Chrome puts the message, which can have several lines, before the first frame
  const header = `${error.name}: ${error.message}`;
  const stack = error.stack ?? "";
  const lines = (stack.startsWith(header) ? stack.slice(header.length) : stack).split("\n");
  return lines
    .flatMap((line) => {
      const [, origin, name, place] = FRAME.exec(line.trimEnd()) ?? [];
      if (origin !== window.location.origin || place == undefined) {
        return [];
      }
      return [name != undefined && CHUNK_NAME.test(name) ? `${name}.${place}` : place];
    })
    .slice(0, MAX_FRAMES);
}

/** The innermost cause that happened in our code: React and others wrap the error that says where. */
function findOrigin(error: Error): { error: Error; frames: string[] } {
  let origin = { error, frames: framesOf(error) };
  let cause = error.cause;
  for (let depth = 0; depth < 5 && cause instanceof Error; depth++) {
    const frames = framesOf(cause);
    if (frames.length > 0) {
      origin = { error: cause, frames };
    }
    cause = cause.cause;
  }
  return origin;
}

/** The app version without build time, and browser and system without details that single people out. */
export function describeApp(
  version: string,
  userAgent = navigator.userAgent,
): Pick<CrashReport, "version" | "browser" | "os"> {
  const [, release, commit] = /^(\d+\.\d+\.\d+)\S* \(([0-9a-f]{7}|local)\b/.exec(version) ?? [];
  // Browsers also claim to be the ones they descend from, so the order matters
  const [browser, major] = (
    [
      ["Edge", /Edg\/(\d{1,4})/],
      ["Firefox", /Firefox\/(\d{1,4})/],
      ["Chrome", /Chrome\/(\d{1,4})/],
      ["Safari", /Version\/(\d{1,4}).* Safari\//],
    ] as const
  )
    .map(([name, pattern]) => [name, pattern.exec(userAgent)?.[1]] as const)
    .find(([, match]) => match != undefined) ?? ["other"];
  const os = (
    [
      [/iPhone|iPad/, "iOS"],
      [/Android/, "Android"],
      [/CrOS/, "ChromeOS"],
      [/Windows/, "Windows"],
      [/Mac OS X/, "macOS"],
      [/Linux/, "Linux"],
    ] as const
  ).find(([pattern]) => pattern.test(userAgent))?.[1];
  return {
    version: release != undefined ? `${release}+${commit}` : "unknown",
    browser: major != undefined ? `${browser} ${major}` : browser,
    os: os ?? "other",
  };
}

/**
 * Describes a crash using only words from fixed lists and places in our own build files, so it
 * can't hold anything from a recording, a connection or a layout. Returns undefined if none of our
 * code was involved, or if there was no crash (a canceled operation).
 */
export function createCrashReport(
  source: CrashSource,
  thrown: unknown,
  version: string,
): CrashReport | undefined {
  if (!(thrown instanceof Error) || thrown.name === "AbortError") {
    return undefined;
  }
  const { error, frames } = findOrigin(thrown);
  if (frames.length === 0) {
    return undefined;
  }
  return {
    ...describeApp(version),
    source,
    error: ERROR_NAMES.has(error.name) ? error.name : "Error",
    reason: reasonOf(error.message),
    frames,
  };
}
