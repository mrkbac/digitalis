// SPDX-License-Identifier: MPL-2.0

import BrowserHttpReader from "@digitalis/suite-base/util/BrowserHttpReader";

/** A file behind a URL that a worker can read synchronously, as SQLite needs it. */
export class RemoteFile {
  readonly #url: string;
  readonly #credentials: RequestCredentials | undefined;
  public readonly size: number;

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
    const request = new XMLHttpRequest();
    request.open("GET", this.#url, false);
    request.responseType = "arraybuffer";
    request.withCredentials = this.#credentials === "include";
    request.setRequestHeader("Range", `bytes=${start}-${end - 1}`);
    request.send();
    const data = request.response as ArrayBuffer | null;
    if (request.status !== 206 || data?.byteLength !== end - start) {
      throw new Error(`Fetching remote file failed. Status code: ${request.status}.`);
    }
    return data;
  }
}
