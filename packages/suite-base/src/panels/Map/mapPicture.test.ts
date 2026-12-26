// SPDX-License-Identifier: MPL-2.0

import { wrapText } from "./mapPicture";

describe("wrapText", () => {
  const widthOf = (text: string) => text.length;

  it("fills lines up to the width and keeps every word", () => {
    expect(wrapText("© Esri, Maxar | © OpenStreetMap contributors", 17, widthOf)).toEqual([
      "© Esri, Maxar | ©",
      "OpenStreetMap",
      "contributors",
    ]);
  });

  it("gives a word wider than the line a line of its own", () => {
    expect(wrapText("a verylongword b", 5, widthOf)).toEqual(["a", "verylongword", "b"]);
  });

  it("has no lines for an empty text", () => {
    expect(wrapText(" ", 5, widthOf)).toEqual([]);
  });
});
