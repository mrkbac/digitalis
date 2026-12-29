// SPDX-License-Identifier: MPL-2.0

const { randomBytes } = require("node:crypto");
const fs = require("node:fs/promises");
const http = require("node:http");
const path = require("node:path");
const { pipeline } = require("node:stream/promises");
const { promisify } = require("node:util");
const { constants, createBrotliDecompress, gzip, zstdCompress } = require("node:zlib");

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
/** The package holds these app files with Brotli and the ending .br only, see build.mjs */
const COMPRESSED = new Set([".css", ".html", ".js", ".json", ".mjs", ".svg", ".ttf", ".wasm"]);

// Fast rather than small: a page is read, packed and sent while the user waits
const ZSTD_OPTIONS = { params: { [constants.ZSTD_c_compressionLevel]: 1 } };
const MAX_REQUEST_BYTES = 1024 * 1024;

const fileVersion = ({ size, mtimeMs }) => `"${size}-${mtimeMs}"`;

const closeMessages = async (messages) => await messages.close();

async function readBody(req) {
  const parts = [];
  let size = 0;
  for await (const part of req) {
    size += part.length;
    if (size > MAX_REQUEST_BYTES) {
      throw new Error("The request is too large");
    }
    parts.push(part);
  }
  return Buffer.concat(parts);
}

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
  #openMessages;
  /** By address: the file, and its messages once the app asked for some */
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

  /** `openMessages` reads a recording's messages, see messages.ts */
  constructor(appRoot, openMessages) {
    this.#appRoot = appRoot;
    this.#openMessages = openMessages;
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

  /** Makes a file, or a recording on a website, readable until `remove`. Returns its path here. */
  add(file) {
    // The app tells the file type from the ending, and names the topic of a table like the file
    const name = encodeURIComponent(path.basename(file));
    const route = `/recordings/${randomBytes(24).toString("hex")}/${name}`;
    this.#recordings.set(route, { file });
    return route;
  }

  remove(route) {
    const recording = this.#recordings.get(route);
    if (!recording) {
      return;
    }
    this.#recordings.delete(route);
    recording.isRemoved = true;
    // Failing to open was already answered
    recording.messages?.then(closeMessages).catch(() => {});
  }

  close() {
    for (const route of this.#recordings.keys()) {
      this.remove(route);
    }
    this.#http.close();
    this.#http.closeAllConnections();
  }

  async #answer(req, res) {
    res.setHeader("X-Content-Type-Options", "nosniff");
    const { pathname } = new URL(req.url, "http://localhost");
    const recording = this.#recordings.get(pathname);
    if (recording && this.#openMessages && req.method === "POST") {
      await this.#sendMessages(recording, req, res);
    } else if (req.method !== "GET" && req.method !== "HEAD") {
      res.writeHead(405).end();
    } else if (recording?.file.startsWith("https://")) {
      await this.#passOn(recording.file, req, res);
    } else {
      await (recording == undefined
        ? this.#sendAppFile(pathname, req, res)
        : this.#sendRecording(recording.file, req, res));
    }
  }

  /** Only the messages the app asks for, packed. Saves most of the traffic of a remote window. */
  async #sendMessages(recording, req, res) {
    const request = JSON.parse(await readBody(req));
    const version = fileVersion(await fs.stat(recording.file));
    // The app knows another version's index, or closed the recording meanwhile
    if ((req.headers["if-match"] ?? version) !== version || recording.isRemoved) {
      res.writeHead(412).end();
      return;
    }
    if (recording.version !== version) {
      // Recorded again, or still being written: its index is a new one
      recording.messages?.then(closeMessages).catch(() => {});
      recording.version = version;
      recording.messages = this.#openMessages(recording.file);
    }
    const messages = await recording.messages;
    let page = await messages.page(request, () => res.destroyed);
    const accepted = req.headers["accept-encoding"] ?? "";
    if (/\bzstd\b/.test(accepted)) {
      page = await promisify(zstdCompress)(page, ZSTD_OPTIONS);
      res.setHeader("Content-Encoding", "zstd");
    } else if (/\bgzip\b/.test(accepted)) {
      page = await promisify(gzip)(page, { level: 1 });
      res.setHeader("Content-Encoding", "gzip");
    }
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Content-Type", "application/octet-stream");
    res.setHeader("Content-Length", page.byteLength);
    res.end(page);
  }

  async #sendRecording(file, req, res) {
    const handle = await fs.open(file, "r");
    try {
      const stats = await handle.stat();
      const { size } = stats;
      res.setHeader("Accept-Ranges", "bytes");
      res.setHeader("Cache-Control", "no-store");
      res.setHeader("Content-Type", "application/octet-stream");
      res.setHeader("ETag", fileVersion(stats));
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

  /** A recording on a website that doesn't answer pages from here. */
  async #passOn(url, req, res) {
    const aborted = new AbortController();
    res.on("close", () => {
      aborted.abort();
    });
    const { range } = req.headers;
    const response = await fetch(url, {
      method: req.method,
      headers: range == undefined ? {} : { Range: range },
      signal: aborted.signal,
    });
    for (const name of ["accept-ranges", "content-length", "content-range", "etag"]) {
      const value = response.headers.get(name);
      if (value != undefined) {
        res.setHeader(name, value);
      }
    }
    res.writeHead(response.status);
    await (response.body ? pipeline(response.body, res) : res.end());
  }

  async #sendAppFile(pathname, req, res) {
    const file = path.join(this.#appRoot, pathname === "/" ? "index.html" : pathname);
    if (!file.startsWith(this.#appRoot + path.sep)) {
      res.writeHead(404).end();
      return;
    }
    const extension = path.extname(file);
    const isCompressed = COMPRESSED.has(extension);
    const handle = await fs.open(isCompressed ? `${file}.br` : file, "r");
    try {
      if (!(await handle.stat()).isFile()) {
        res.writeHead(404).end();
        return;
      }
      // Same policy as the website: other sites' images load without cookies
      res.setHeader("Cross-Origin-Embedder-Policy", "credentialless");
      res.setHeader("Content-Type", MIME_TYPES[extension] ?? "application/octet-stream");
      // Build files carry a hash in their name. Keeping them matters over a slow SSH connection.
      res.setHeader(
        "Cache-Control",
        /[0-9a-f]{16}\.\w+$/.test(file) ? "max-age=31536000, immutable" : "no-cache",
      );
      const unpack = isCompressed && !/\bbr\b/.test(req.headers["accept-encoding"] ?? "");
      if (isCompressed && !unpack) {
        res.setHeader("Content-Encoding", "br");
      }
      if (req.method === "HEAD") {
        res.end();
        return;
      }
      const stream = handle.createReadStream({ autoClose: false });
      await (unpack ? pipeline(stream, createBrotliDecompress(), res) : pipeline(stream, res));
    } finally {
      await handle.close();
    }
  }
}

module.exports = { COMPRESSED, Server, parseRange };
