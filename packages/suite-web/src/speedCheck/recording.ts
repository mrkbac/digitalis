// SPDX-License-Identifier: MPL-2.0

/** The app's sample recording, see SampleBoreasDataSourceFactory. */
const RECORDING_URL = "https://pub-28ff7cafca60457aa0fb10e79c70ff4b.r2.dev/boreas-showcase-v2.mcap";
const FILE_NAME = "speed-check.mcap";

/**
 * The recording from this device's storage, downloaded first if it isn't there: read over the
 * network while playing, the numbers would show the connection.
 */
export async function loadRecording(onProgress: (share: number) => void): Promise<File> {
  // For tests against another copy of the recording
  const url = new URLSearchParams(window.location.search).get("speed-check-file") ?? RECORDING_URL;
  const folder = await navigator.storage.getDirectory();
  const saved = await folder.getFileHandle(FILE_NAME).then(
    async (handle) => await handle.getFile(),
    () => undefined,
  );
  // An interrupted save leaves an empty file
  if (saved && saved.size > 0) {
    return saved;
  }

  const download = await fetch(url);
  if (!download.ok || !download.body) {
    throw new Error(`Downloading the recording failed (${download.status})`);
  }
  const size = Number(download.headers.get("content-length"));
  let loaded = 0;
  const body = download.body.pipeThrough(
    new TransformStream<Uint8Array<ArrayBuffer>, Uint8Array<ArrayBuffer>>({
      transform: (chunk, controller) => {
        loaded += chunk.byteLength;
        onProgress(size > 0 ? loaded / size : 0);
        controller.enqueue(chunk);
      },
    }),
  );
  const file = new File([await new Response(body).blob()], FILE_NAME);
  try {
    const handle = await folder.getFileHandle(FILE_NAME, { create: true });
    await file.stream().pipeTo(await handle.createWritable());
  } catch {
    // Not enough storage: this run works from the download itself, the next one downloads again
  }
  return file;
}

export async function removeRecording(): Promise<void> {
  const folder = await navigator.storage.getDirectory();
  await folder.removeEntry(FILE_NAME);
}
