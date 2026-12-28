/** @jest-environment jsdom */

// SPDX-License-Identifier: MPL-2.0

import { createCrashReport, describeApp } from "./crashReport";

const ORIGIN = window.location.origin;
const VERSION = "1.24.0 (0a1b2c3, built 2026-01-02 03:04 UTC)";
const FILE = "main.0123456789abcdef.js";

/** Stands for anything from a recording, a connection or a layout. */
const SECRET = "secret";

function errorWith({ name = "TypeError", message = "", stack = `at a (${ORIGIN}/${FILE}:1:2)` }) {
  const error = new Error(message);
  error.name = name;
  error.stack = stack;
  return error;
}

describe("createCrashReport", () => {
  it("reports the error's type, a fixed reason and places in build files", () => {
    const message = "Cannot read properties of undefined (reading 'secret')";
    const report = createCrashReport(
      "render",
      errorWith({
        message,
        stack: [
          `TypeError: ${message}`,
          `    at render (${ORIGIN}/${FILE}:12:345)`,
          `    at async ${ORIGIN}/fedcba9876543210.js:6:7`,
        ].join("\n"),
      }),
      VERSION,
    );

    expect(report).toEqual({
      version: "1.24.0+0a1b2c3",
      browser: expect.any(String),
      os: expect.any(String),
      source: "render",
      error: "TypeError",
      reason: "undefined-value",
      frames: [`${FILE}:12:345`, "fedcba9876543210.js:6:7"],
    });
  });

  it("reads Firefox and Safari stacks", () => {
    const stack = `render@${ORIGIN}/${FILE}:12:345\n@${ORIGIN}/app/startup-app.0123456789abcdef.js:6:7\n`;

    expect(createCrashReport("error", errorWith({ stack }), VERSION)?.frames).toEqual([
      `${FILE}:12:345`,
      "startup-app.0123456789abcdef.js:6:7",
    ]);
  });

  it.each([
    [`"/${SECRET}/topic" is not a function`],
    [`Cannot read properties of undefined (reading '${SECRET}')`],
    [`Failed to fetch: https://${SECRET}.example/${SECRET}.mcap?token=${SECRET}`],
    [`Unexpected token 's', "${SECRET}" is not valid JSON`],
    [`Minified React error #31; visit https://react.dev/errors/31?args[]=${SECRET}`],
    [`${SECRET}\n    at ${SECRET} (${ORIGIN}/${SECRET}.0123456789abcdef.js:1:2)\n${SECRET}`],
    [SECRET],
  ])("keeps data out of the report: message %j", (message) => {
    const error = errorWith({
      message,
      stack: `TypeError: ${message}\n    at a (${ORIGIN}/${FILE}:1:2)`,
    });

    const json = JSON.stringify(createCrashReport("error", error, VERSION));

    expect(json).toContain(FILE);
    expect(json).not.toContain(SECRET);
  });

  it.each([
    // Functions can be named after a computed key
    [`    at Object./${SECRET}/topic [as onMessage] (${ORIGIN}/${FILE}:1:2)`],
    [`/${SECRET}/topic@${ORIGIN}/${FILE}:1:2`],
    [`    at a (https://${SECRET}.example/x.0123456789abcdef.js:1:2)`],
    [`    at a (${ORIGIN}/${SECRET}.js:1:2)`],
    [`    at a (${ORIGIN}/${SECRET}.0123456789abcdef.js:1:2)`],
    [`    at a (${ORIGIN}/?ds.url=wss://${SECRET}:8765:1:2)`],
    [`    at a (${ORIGIN}/?x=/${SECRET}.0123456789abcdef.js:1:2)`],
    [`    at a (blob:${ORIGIN}/${SECRET}:1:2)`],
    [`    at a (blob:${ORIGIN}/${SECRET}/${FILE}:1:2)`],
    [`    at a (file:///home/${SECRET}/x.0123456789abcdef.js:1:2)`],
    [`    at eval (eval at ${SECRET} (${ORIGIN}/${FILE}:1:2), <anonymous>:3:4)`],
  ])("keeps data out of the report: stack line %j", (line) => {
    const error = errorWith({
      stack: `${line}\n    at a (${ORIGIN}/${FILE}:5:6)`,
    });

    const report = createCrashReport("error", error, VERSION);

    expect(report?.frames).toContain(`${FILE}:5:6`);
    expect(JSON.stringify(report)).not.toContain(SECRET);
  });

  it("keeps data out of the report: a message changed after the stack was made", () => {
    const error = new Error(`x\n${ORIGIN}/${SECRET}.0123456789abcdef.js:1:2`);
    expect(error.stack).toContain(SECRET);
    error.message = `Loading failed: ${error.message}`;

    const report = createCrashReport("error", error, VERSION);

    expect(report?.frames).toEqual(["0123456789abcdef.js:1:2"]);
  });

  it("reports only names the browser uses for its own errors", () => {
    const report = createCrashReport("error", errorWith({ name: SECRET }), VERSION);

    expect(report?.error).toBe("Error");
  });

  it("reports the cause of a wrapped error, if it happened in our code", () => {
    const cause = errorWith({
      name: "RangeError",
      stack: `at b (${ORIGIN}/${FILE}:3:4)`,
    });
    const wrapped = errorWith({
      name: "Error",
      message: "Minified React error #520; visit",
    });
    wrapped.cause = cause;
    cause.cause = wrapped;
    expect(createCrashReport("recovered", wrapped, VERSION)).toMatchObject({
      error: "RangeError",
      frames: [`${FILE}:3:4`],
    });

    wrapped.cause = errorWith({
      stack: "at b (https://other.example/x.js:3:4)",
    });
    expect(createCrashReport("recovered", wrapped, VERSION)).toMatchObject({
      reason: "react-520",
      frames: [`${FILE}:1:2`],
    });
  });

  it.each(["12345678:1", "1:123456789"])("drops a place no build file has: %s", (place) => {
    const stack = `at a (${ORIGIN}/${FILE}:${place})\nat b (${ORIGIN}/${FILE}:5:6)`;

    expect(createCrashReport("error", errorWith({ stack }), VERSION)?.frames).toEqual([
      `${FILE}:5:6`,
    ]);
  });

  it("limits the number of frames", () => {
    const stack = Array.from({ length: 50 }, (_, i) => `at a (${ORIGIN}/${FILE}:1:${i})`).join(
      "\n",
    );

    expect(createCrashReport("error", errorWith({ stack }), VERSION)?.frames).toHaveLength(20);
  });

  it.each([
    ["an error outside our code", errorWith({ stack: "at a (chrome-extension://abc/x.js:1:2)" })],
    ["a blob", errorWith({ stack: `at a (blob:${ORIGIN}/${FILE}:1:2)` })],
    [
      "another site's address that holds ours",
      errorWith({
        stack: `at a (https://other.example/?next=${ORIGIN}/${FILE}:1:2)`,
      }),
    ],
    ["a canceled operation", errorWith({ name: "AbortError" })],
    ["a value that is no error", SECRET],
    ["nothing", undefined],
  ])("ignores %s", (_name, error) => {
    expect(createCrashReport("rejection", error, VERSION)).toBeUndefined();
  });
});

describe("describeApp", () => {
  it.each([
    [
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36",
      "Chrome 143",
      "Windows",
    ],
    [
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.3650.75",
      "Edge 143",
      "Windows",
    ],
    [
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Safari/605.1.15",
      "Safari 18",
      "macOS",
    ],
    [
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1",
      "Safari 18",
      "iOS",
    ],
    [
      "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36",
      "Chrome 143",
      "Android",
    ],
    [
      "Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0",
      "Firefox 140",
      "Linux",
    ],
    [SECRET, "other", "other"],
  ])("reads %s", (userAgent, browser, os) => {
    expect(describeApp(VERSION, userAgent)).toMatchObject({ browser, os });
  });

  it("leaves out a version it doesn't know the form of", () => {
    expect(describeApp(`${SECRET} build`).version).toBe("unknown");
    expect(describeApp("1.24.0 (local, built 2026-01-02 03:04 UTC)").version).toBe("1.24.0+local");
  });
});
