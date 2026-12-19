// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

/** A picked file, with its handle where the browser gives one (only handles reopen after a reload) */
export type PickedFile = { file: File; handle?: FileSystemFileHandle };

/**
 * Lets the user pick files. Uses showOpenFilePicker() where it exists (Chromium), and an
 * `<input type="file">` elsewhere (Firefox, Safari, phones and tablets), which gives files without
 * handles. Returns an empty array when the user cancels.
 */
export default async function showOpenFilePicker(
  options: OpenFilePickerOptions = {},
): Promise<PickedFile[]> {
  if (!("showOpenFilePicker" in window)) {
    return await pickWithInput(options);
  }
  try {
    const handles = await window.showOpenFilePicker(options);
    return await Promise.all(
      handles.map(async (handle) => ({ file: await handle.getFile(), handle })),
    );
  } catch (err: unknown) {
    if (err instanceof Error && err.name === "AbortError") {
      return [];
    }
    throw err;
  }
}

async function pickWithInput(options: OpenFilePickerOptions): Promise<PickedFile[]> {
  const input = document.createElement("input");
  input.type = "file";
  input.multiple = options.multiple === true;
  // iOS greys out files whose extension it doesn't know (.mcap, .bag, ...) when `accept` lists it,
  // so touch devices offer every file; callers check the extension anyway. Only extensions go in
  // `accept`: a broad MIME type like application/octet-stream would let any file through.
  if (!matchMedia("(pointer: coarse)").matches) {
    input.accept = (options.types ?? [])
      .flatMap((type) => Object.values(type.accept ?? {}).flat())
      .join(",");
  }
  input.style.display = "none";
  // Safari opens the picker only for an input in the document
  document.body.appendChild(input);
  try {
    const files = await new Promise<File[]>((resolve) => {
      input.addEventListener("change", () => {
        resolve(Array.from(input.files ?? []));
      });
      input.addEventListener("cancel", () => {
        resolve([]);
      });
      input.click();
    });
    return files.map((file) => ({ file }));
  } finally {
    input.remove();
  }
}
