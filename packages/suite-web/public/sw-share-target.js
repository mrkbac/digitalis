// SPDX-License-Identifier: MPL-2.0

// Imported by the generated service worker (rspackConfigs.ts). Files shared to the installed app
// (`share_target` in manifest.webmanifest) arrive here as a form post. They are written to the
// browser's private file storage, where the app opens them (useLaunchActions.ts).
//
// Not `request.formData()`: it keeps whole files in memory and fails for large recordings.
const SHARED_FILES_FOLDER = "shared-files"; // same name in util/launchAction.ts

/** Index of `needle` in `bytes`, or -1. */
function indexOfBytes(bytes, needle, from = 0) {
  for (let at = bytes.indexOf(needle[0], from); at !== -1; at = bytes.indexOf(needle[0], at + 1)) {
    if (at + needle.length > bytes.length) {
      return -1;
    }
    let matched = 1;
    while (matched < needle.length && bytes[at + matched] === needle[matched]) {
      matched++;
    }
    if (matched === needle.length) {
      return at;
    }
  }
  return -1;
}

/** The file name in a part's headers; undefined for a part that isn't a file. */
function fileNameOf(headers) {
  const name = /;\s*filename="([^"]*)"/i.exec(headers)?.[1];
  // Browsers escape only these three. Android may give a path instead of a name.
  return name
    ?.replace(/%22|%0D|%0A/gi, "_")
    .split(/[\\/]/)
    .pop();
}

/**
 * Writes each file of a multipart form to what `createFile` returns for its name, a piece at a
 * time.
 */
async function writeFormFiles(body, boundary, createFile) {
  const reader = body.getReader();
  const delimiter = new TextEncoder().encode(`\r\n--${boundary}`);
  const headersEnd = new TextEncoder().encode("\r\n\r\n");
  // The first delimiter has no line break before it
  let buffer = delimiter.slice(0, 2);
  const readMore = async () => {
    const { done, value } = await reader.read();
    if (done) {
      throw new Error("The shared form ended early");
    }
    const joined = new Uint8Array(buffer.length + value.length);
    joined.set(buffer);
    joined.set(value, buffer.length);
    buffer = joined;
  };
  /** Takes the bytes up to `needle`, and drops the needle. */
  const readUntil = async (needle, write) => {
    let at;
    while ((at = indexOfBytes(buffer, needle)) === -1) {
      // The needle may be cut in two by the end of this piece
      const complete = Math.max(0, buffer.length - needle.length + 1);
      if (write && complete > 0) {
        await write(buffer.slice(0, complete));
        buffer = buffer.slice(complete);
      }
      await readMore();
    }
    const head = buffer.slice(0, at);
    buffer = buffer.slice(at + needle.length);
    await write?.(head);
    return head;
  };

  await readUntil(delimiter);
  for (;;) {
    while (buffer.length < 2) {
      await readMore();
    }
    if (buffer[0] === 0x2d && buffer[1] === 0x2d) {
      return; // "--" after the last delimiter
    }
    const name = fileNameOf(new TextDecoder().decode(await readUntil(headersEnd)));
    if (!name) {
      await readUntil(delimiter, async () => {});
      continue;
    }
    const file = await createFile(name);
    try {
      await readUntil(delimiter, async (bytes) => {
        await file.write(bytes);
      });
    } catch (error) {
      await file.abort();
      throw error;
    }
    await file.close();
  }
}

let lastShareId = 0;
const arrivingShareIds = new Set();

/**
 * Stores the files in a folder of their own, because another share can still be arriving, and the
 * files of the last one can be open. Returns the folder's name, undefined if that failed.
 */
async function receiveSharedFiles(request) {
  // Later shares have higher numbers
  lastShareId = Math.max(Date.now(), lastShareId + 1);
  const shareId = lastShareId;
  arrivingShareIds.add(shareId);
  try {
    return await storeSharedFiles(request, shareId);
  } finally {
    arrivingShareIds.delete(shareId);
  }
}

async function storeSharedFiles(request, shareId) {
  const root = await navigator.storage.getDirectory();
  const shares = await root.getDirectoryHandle(SHARED_FILES_FOLDER, { create: true });
  try {
    const boundary = /boundary="?([^";]+)/i.exec(request.headers.get("content-type"))[1];
    const folder = await shares.getDirectoryHandle(String(shareId), { create: true });
    const names = new Set();
    await writeFormFiles(request.body, boundary, async (name) => {
      let freeName = name;
      for (let count = 2; names.has(freeName); count++) {
        freeName = `${count} ${name}`;
      }
      names.add(freeName);
      const handle = await folder.getFileHandle(freeName, { create: true });
      return await handle.createWritable();
    });
    if (names.size === 0) {
      throw new Error("The shared form has no files");
    }
  } catch (error) {
    // E.g. a full disk. The app says that there is no file to open.
    console.error("Failed to receive the shared files", error);
    await shares.removeEntry(String(shareId), { recursive: true }).catch(() => {});
    return undefined;
  }
  // Only the latest share is kept. One that is still arriving is opened once it is complete; the
  // next share removes it.
  for await (const name of shares.keys()) {
    if (Number(name) < shareId && !arrivingShareIds.has(Number(name))) {
      await shares.removeEntry(name, { recursive: true }).catch(() => {});
    }
  }
  return shareId;
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (
    request.method !== "POST" ||
    request.mode !== "navigate" ||
    request.url !== new URL("share", self.registration.scope).href
  ) {
    return;
  }
  event.respondWith(
    receiveSharedFiles(request)
      .catch((error) => console.error("Failed to store the shared files", error))
      .then((shareId) => {
        const url = new URL("./?open=shared", self.registration.scope);
        if (shareId != undefined) {
          url.searchParams.set("share", shareId);
        }
        return Response.redirect(url.href, 303);
      }),
  );
});
