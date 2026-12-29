// SPDX-License-Identifier: MPL-2.0

import BrowserHttpReader from "@digitalis/suite-base/util/BrowserHttpReader";

/** For 1 MB, before the second try */
const TIMEOUT_MS = 20_000;

/** A file behind a URL that a worker can read synchronously, as SQLite needs it. */
export class RemoteFile {
  readonly #url: string;
  readonly #credentials: RequestCredentials | undefined;
  public readonly size: number;
  /** Of the last answer, 0 without one */
  #status = 0;
  /** Why the last read failed */
  public error: Error | undefined;

  private constructor(url: string, credentials: RequestCredentials | undefined, size: number) {
    this.#url = url;
    this.#credentials = credentials;
    this.size = size;
  }

  public static async open(url: string, credentials?: RequestCredentials): Promise<RemoteFile> {
    const { size } = await new BrowserHttpReader(url, { credentials }).open();
    return new RemoteFile(url, credentials, size);
  }

  /** Blocks until the bytes from `start` up to `end` are there. */
  public read(start: number, end: number): ArrayBuffer {
    this.error = undefined;
    // Once more, since connections drop
    const data = this.#request(start, end) ?? this.#request(start, end);
    if (!data) {
      const reason =
        this.#status >= 400
          ? `the server answered with status ${this.#status}`
          : "the connection was lost, or the file changed";
      this.error = new Error(`Couldn't read <${this.#url}>: ${reason}. Open it again.`);
      throw this.error;
    }
    return data;
  }

  #request(start: number, end: number): ArrayBuffer | undefined {
    this.#status = 0;
    const request = new XMLHttpRequest();
    request.open("GET", this.#url, false);
    request.timeout = TIMEOUT_MS;
    request.responseType = "arraybuffer";
    request.withCredentials = this.#credentials === "include";
    request.setRequestHeader("Range", `bytes=${start}-${end - 1}`);
    try {
      request.send();
    } catch {
      return undefined;
    }
    this.#status = request.status;
    const data = request.response as ArrayBuffer | null;
    const range = request.getResponseHeader("Content-Range");
    const isSameSize =
      range == undefined || range.endsWith("/*") || range.endsWith(`/${this.size}`);
    return request.status === 206 && data?.byteLength === end - start && isSameSize
      ? data
      : undefined;
  }
}
