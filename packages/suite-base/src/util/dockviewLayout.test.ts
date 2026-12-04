// SPDX-License-Identifier: MPL-2.0

import { layoutToDockview } from "./dockviewLayout";

describe("layoutToDockview", () => {
  it("keeps only the first of a panel listed twice, which dockview can't load", () => {
    const json = layoutToDockview({
      direction: "row",
      children: [{ panels: ["Plot!a", "3D!b"] }, { panels: ["Plot!a"], active: "Plot!a" }],
    });
    const [first, second] = json.grid.root.data as { data: { id: string; views: string[] } }[];
    expect(first!.data.views).toEqual(["Plot!a", "3D!b"]);
    expect(second!.data.views).toEqual([]);
    expect(second!.data.id).not.toBe(first!.data.id);
    expect(Object.keys(json.panels)).toEqual(["Plot!a", "3D!b"]);
  });
});
