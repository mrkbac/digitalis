/** @jest-environment jsdom */
// SPDX-License-Identifier: MPL-2.0

import { chartToPng } from "./chartImage";

const options = {
  background: "#000",
  textColor: "#fff",
  fontFamily: "sans-serif",
  laneTextColor: (color: string) => color,
};

function mockCanvas(blob: Blob | null) {
  const fillText = vi.fn();
  const drawImage = vi.fn();
  const scale = vi.fn();
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    fillRect: vi.fn(),
    drawImage,
    scale,
    fillText,
    measureText: () => ({ width: 40 }),
  } as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((done) => {
    done(blob);
  });
  const chart = document.createElement("canvas");
  chart.width = 800;
  chart.height = 400;
  Object.defineProperty(chart, "clientWidth", { value: 400 });
  Object.defineProperty(chart, "clientHeight", { value: 200 });
  return { chart, fillText, drawImage, scale };
}

describe("chartToPng", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("draws each series name at its row and each lane label at its lane", async () => {
    const png = new Blob(["png"]);
    const { chart, fillText, drawImage, scale } = mockCanvas(png);
    const result = await chartToPng(chart, {
      ...options,
      paths: [
        { value: "/a.mode", timestampMethod: "receiveTime" },
        { value: "/b.mode", label: "Mode", timestampMethod: "receiveTime" },
      ],
      rows: [
        { top: 0, span: 9 },
        { top: -9, span: 9, lanes: [{ label: "ON", color: "#f00", y: -21 }] },
      ],
    });

    expect(result).toBe(png);
    expect(drawImage).toHaveBeenCalledWith(chart, 0, 0);
    expect(scale).toHaveBeenCalledWith(2, 2);
    // 64 px per 9 y units: the second row starts 64 px down, the lane is 18 units below the top
    expect(fillText.mock.calls).toEqual([
      ["/a.mode", 8, 14],
      ["ON", 392, 128],
      ["Mode", 8, 78],
    ]);
  });

  it("rejects when the image can't be encoded", async () => {
    const { chart } = mockCanvas(null);
    await expect(chartToPng(chart, { ...options, paths: [], rows: [] })).rejects.toThrow("800x400");
  });
});
