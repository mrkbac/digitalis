// SPDX-License-Identifier: MPL-2.0

const { randomBytes } = require("node:crypto");
const fs = require("node:fs/promises");
const http = require("node:http");
const path = require("node:path");
const { pipeline } = require("node:stream/promises");
const { createGzip } = require("node:zlib");

const MIME_TYPES = {
  ".css": "text/css",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".json": "application/json",
  ".mjs": "text/javascript",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".ttf": "font/ttf",
  ".wasm": "application/wasm",
  ".webmanifest": "application/manifest+json",
  ".woff2": "font/woff2",
};
const COMPRESSED = new Set([".css", ".html", ".js", ".json", ".mjs", ".svg", ".ttf", ".wasm"]);

/** First and last byte of a `Range` header, or undefined if the file has no such part. */
function parseRange(header, size) {
  const [, first, last] = /^bytes=(\d*)-(\d*)$/.exec(header) ?? [];
  if (first == undefined || (first === "" && last === "")) {
    return undefined;
  }
  const start = first === "" ? Math.max(0, size - Number(last)) : Number(first);
  const end = first === "" || last === "" ? size - 1 : Math.min(Number(last), size - 1);
  return start <= end ? { start, end } : undefined;
}

/**
 * Serves the app and the recordings that were added to it, on this machine only. Recordings are
 * read in the parts the app asks for. Their addresses can't be guessed, so another program or web
 * page can't read them.
 */
class Server {
  #appRoot;
  #recordings = new Map();
  #http = http.createServer((req, res) => {
    this.#answer(req, res).catch((error) => {
      if (res.headersSent) {
        // Includes a request the app aborted because it needs another part of the recording
        res.destroy();
      } else {
        res.writeHead(error.code === "ENOENT" ? 404 : 500).end();
      }
    });
  });

  constructor(appRoot) {
    this.#appRoot = appRoot;
  }

  /** Starts on `port`, or on a free one if it is taken. Returns the port. */
  async listen(port) {
    const start = async (wanted) => {
      await new Promise((resolve, reject) => {
        this.#http.once("error", reject);
        this.#http.listen(wanted, "127.0.0.1", () => {
          this.#http.off("error", reject);
          resolve();
        });
      });
      return this.#http.address().port;
    };
    try {
      return await start(port);
    } catch (error) {
      if (error.code !== "EADDRINUSE" && error.code !== "EACCES") {
        throw error;
      }
      return await start(0);
    }
  }

  /** Makes a recording readable until `remove` and returns its path on this server. */
  add(file) {
    // The app tells the file type from the ending
    const route = `/recordings/${randomBytes(24).toString("hex")}${path.extname(file)}`;
    this.#recordings.set(route, file);
    return route;
  }

  remove(route) {
    this.#recordings.delete(route);
  }

  close() {
    this.#http.close();
    this.#http.closeAllConnections();
  }

  async #answer(req, res) {
    res.setHeader("X-Content-Type-Options", "nosniff");
    if (req.method !== "GET" && req.method !== "HEAD") {
      res.writeHead(405).end();
      return;
    }
    const { pathname } = new URL(req.url, "http://localhost");
    const recording = this.#recordings.get(pathname);
    await (recording == undefined
      ? this.#sendAppFile(pathname, req, res)
      : this.#sendRecording(recording, req, res));
  }

  async #sendRecording(file, req, res) {
    const handle = await fs.open(file, "r");
    try {
      const { size, mtimeMs } = await handle.stat();
      res.setHeader("Accept-Ranges", "bytes");
      res.setHeader("Cache-Control", "no-store");
      res.setHeader("Content-Type", "application/octet-stream");
      res.setHeader("ETag", `"${size}-${mtimeMs}"`);
      let range = { start: 0, end: size - 1 };
      if (req.headers.range != undefined) {
        range = parseRange(req.headers.range, size);
        if (!range) {
          res.writeHead(416, { "Content-Range": `bytes */${size}` }).end();
          return;
        }
        res.statusCode = 206;
        res.setHeader("Content-Range", `bytes ${range.start}-${range.end}/${size}`);
      }
      res.setHeader("Content-Length", range.end - range.start + 1);
      if (req.method === "HEAD" || size === 0) {
        res.end();
        return;
      }
      await pipeline(handle.createReadStream({ ...range, autoClose: false }), res);
    } finally {
      await handle.close();
    }
  }

  async #sendAppFile(pathname, req, res) {
    const file = path.join(this.#appRoot, pathname === "/" ? "index.html" : pathname);
    if (!file.startsWith(this.#appRoot + path.sep)) {
      res.writeHead(404).end();
      return;
    }
    const handle = await fs.open(file, "r");
    try {
      if (!(await handle.stat()).isFile()) {
        res.writeHead(404).end();
        return;
      }
      const extension = path.extname(file);
      // Same policy as the website: other sites' images load without cookies
      res.setHeader("Cross-Origin-Embedder-Policy", "credentialless");
      res.setHeader("Content-Type", MIME_TYPES[extension] ?? "application/octet-stream");
      // Build files carry a hash in their name. Keeping them matters over a slow SSH connection.
      res.setHeader(
        "Cache-Control",
        /[0-9a-f]{16}\.\w+$/.test(file) ? "max-age=31536000, immutable" : "no-cache",
      );
      const compress =
        COMPRESSED.has(extension) && /\bgzip\b/.test(req.headers["accept-encoding"] ?? "");
      if (compress) {
        res.setHeader("Content-Encoding", "gzip");
      }
      if (req.method === "HEAD") {
        res.end();
        return;
      }
      const stream = handle.createReadStream({ autoClose: false });
      await (compress ? pipeline(stream, createGzip(), res) : pipeline(stream, res));
    } finally {
      await handle.close();
    }
  }
}

module.exports = { Server, parseRange };
