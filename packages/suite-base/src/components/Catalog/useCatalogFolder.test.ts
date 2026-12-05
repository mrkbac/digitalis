// SPDX-License-Identifier: MPL-2.0

import { folderId } from "./useCatalogFolder";

describe("folderId", () => {
  it("tells two folders apart even with one name, and keeps a folder's id on rescans", () => {
    const first = async () => [];
    const second = async () => [];
    expect(folderId(first)).not.toEqual(folderId(second));
    expect(folderId(first)).toEqual(folderId(first));
  });
});
