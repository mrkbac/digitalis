// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { unwrap } from "@digitalis/den/monads";
import { parseMessagePath } from "@digitalis/message-path";

import { computeHistogram } from "../utils/analysis";
import { SeriesConfigKey, SeriesItem } from "./IDatasetsBuilder";
import { DataItem, TimestampDatasetsBuilderImpl } from "./TimestampDatasetsBuilderImpl";

vi.mock("../utils/analysis", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../utils/analysis")>();
  return { ...actual, computeHistogram: vi.fn(actual.computeHistogram) };
});

function seriesItem(
  key: string,
  overrides: Partial<SeriesItem> & { path?: string } = {},
): SeriesItem {
  const { path = "/topic.value", ...rest } = overrides;
  return {
    configIndex: Number(key),
    key: key as SeriesConfigKey,
    messagePath: path,
    parsed: unwrap(parseMessagePath(path)),
    color: "red",
    contrastColor: "blue",
    enabled: true,
    timestampMethod: "receiveTime",
    lineSize: 1,
    showLine: true,
    ...rest,
  };
}

const items = (xs: number[], y: (x: number) => number = (x) => x): DataItem[] =>
  xs.map((x) => ({
    x,
    y: y(x),
    value: y(x),
    receiveTime: { sec: x, nsec: 0 },
    headerStamp: { sec: x, nsec: 1 },
  }));

const range = (start: number, end: number): number[] =>
  Array.from({ length: end - start }, (_, i) => start + i);

function build(config: SeriesItem[]): TimestampDatasetsBuilderImpl {
  const builder = new TimestampDatasetsBuilderImpl();
  builder.applyAction({ type: "update-series-config", seriesItems: config });
  return builder;
}

const key = "0" as SeriesConfigKey;
const viewport = { size: { width: 1000, height: 500 }, bounds: {} };

describe("TimestampDatasetsBuilderImpl", () => {
  describe("live data budget", () => {
    const appendLive = (
      builder: TimestampDatasetsBuilderImpl,
      series: string,
      xs: number[],
      batch = 100,
    ) => {
      for (let i = 0; i < xs.length; i += batch) {
        builder.applyAction({
          type: "append-current",
          series: series as SeriesConfigKey,
          items: items(xs.slice(i, i + batch)),
        });
      }
    };

    it("thins old live data evenly instead of dropping it once over budget", () => {
      // GIVEN a budget of 1000 current rows
      const builder = new TimestampDatasetsBuilderImpl(1000);
      builder.applyAction({ type: "update-series-config", seriesItems: [seriesItem("0")] });

      // WHEN 20x the budget streams in
      appendLive(builder, "0", range(0, 20_000));

      // THEN the whole time range is kept within budget, evenly spaced, newest sample included
      const xs = builder.getCsvData()[0]!.data.map((item) => item.x);
      expect(xs.length).toBeLessThanOrEqual(1000);
      expect(xs.length).toBeGreaterThan(250);
      expect(xs[0]).toBe(0);
      expect(xs.at(-1)).toBe(19_999);
      const gaps = xs.slice(1).map((x, i) => x - xs[i]!);
      expect(Math.max(...gaps.slice(0, -1))).toBeLessThanOrEqual(
        2 * Math.min(...gaps.slice(0, -1)),
      );
    });

    it("keeps one-sample spikes through repeated thinning", () => {
      // GIVEN a flat signal with single-sample spikes, early (halved many times) and late
      // (folded into a row while thinning is active)
      const builder = new TimestampDatasetsBuilderImpl(100);
      builder.applyAction({ type: "update-series-config", seriesItems: [seriesItem("0")] });
      const spikes = new Map([
        [777, 5],
        [15_555, -7],
        [19_998, 3],
      ]);
      for (let i = 0; i < 20_000; i += 100) {
        builder.applyAction({
          type: "append-current",
          series: key,
          items: items(range(i, i + 100), (x) => spikes.get(x) ?? 0),
        });
      }

      // THEN every spike is still plotted, within budget, and the newest sample too
      const data = builder.getCsvData()[0]!.data;
      expect(data.length).toBeLessThanOrEqual(100);
      expect(data.filter((item) => item.y !== 0).map((item) => [item.x, item.y])).toEqual(
        [...spikes].map(([x, y]) => [x, y]),
      );
      expect(data.at(-1)!.x).toBe(19_999);
    });

    it("thins the busiest series and leaves sparse ones intact", () => {
      // GIVEN a fast and a slow series sharing a budget of 1000 rows
      const builder = new TimestampDatasetsBuilderImpl(500);
      builder.applyAction({
        type: "update-series-config",
        seriesItems: [seriesItem("0"), seriesItem("1")],
      });

      // WHEN the fast one overflows the budget
      appendLive(builder, "0", range(0, 5000));
      appendLive(
        builder,
        "1",
        range(0, 100).map((x) => x * 50),
      );

      // THEN only the fast one lost resolution
      const [fast, slow] = builder.getCsvData();
      expect(slow!.data).toHaveLength(100);
      expect(fast!.data.length + slow!.data.length).toBeLessThanOrEqual(1000);
      expect(fast!.data.at(-1)!.x).toBe(4999);
    });

    it("keeps line breaks in thinned live data", () => {
      // GIVEN thinning is active
      const builder = new TimestampDatasetsBuilderImpl(100);
      builder.applyAction({ type: "update-series-config", seriesItems: [seriesItem("0")] });
      appendLive(builder, "0", range(0, 1000));

      // WHEN a gap arrives
      builder.applyAction({
        type: "append-current",
        series: key,
        items: [{ ...items([1000])[0]!, y: NaN, value: null }, ...items([1001])],
      });

      // THEN the gap is plotted
      const ys = builder.getCsvData()[0]!.data.map((item) => item.y);
      expect(ys.some(Number.isNaN)).toBe(true);
    });

    it("keeps the newest sample of a thinned group when a gap ends it", () => {
      // GIVEN thinning folds flat live samples into groups
      const builder = new TimestampDatasetsBuilderImpl(100);
      builder.applyAction({ type: "update-series-config", seriesItems: [seriesItem("0")] });
      builder.applyAction({
        type: "append-current",
        series: key,
        items: items(range(0, 1000), () => 0),
      });

      // WHEN a spike and a few flat samples arrive, then a gap
      builder.applyAction({
        type: "append-current",
        series: key,
        items: [
          ...items(range(1000, 1003), (x) => (x === 1000 ? 100 : 0)),
          { ...items([1003])[0]!, y: NaN, value: null },
        ],
      });

      // THEN the spike stays, and the line still reaches the newest sample before it breaks
      const data = builder.getCsvData()[0]!.data;
      expect(data.some((item) => item.y === 100)).toBe(true);
      expect(data.slice(-2).map((item) => item.x)).toEqual([1002, 1003]);
      expect(data.at(-1)!.y).toBeNaN();
    });

    it("keeps line breaks when halving", () => {
      const builder = new TimestampDatasetsBuilderImpl(3);
      builder.applyAction({ type: "update-series-config", seriesItems: [seriesItem("0")] });
      builder.applyAction({
        type: "append-current",
        series: key,
        items: items([0, 1, 2, 3], (x) => (x === 1 ? NaN : x)),
      });
      const ys = builder.getCsvData()[0]!.data.map((item) => item.y);
      expect(ys).toEqual([0, NaN, 3]);
    });

    it("keeps gaps within the budget when many samples are gaps", () => {
      // GIVEN every other sample is a gap and the budget is 4 rows
      const builder = new TimestampDatasetsBuilderImpl(4);
      builder.applyAction({ type: "update-series-config", seriesItems: [seriesItem("0")] });
      appendLive(builder, "0", range(0, 40), 10);
      builder.applyAction({
        type: "append-current",
        series: key,
        items: items(range(40, 80), (x) => (x % 2 === 0 ? x : NaN)),
      });

      // THEN the budget holds, a gap is still plotted, and the newest value is kept
      const data = builder.getCsvData()[0]!.data;
      expect(data.length).toBeLessThanOrEqual(4);
      expect(data.some((item) => Number.isNaN(item.y))).toBe(true);
      expect(data.at(-1)!.x).toBe(79);
    });

    it("computes stream modifiers over every sample, not the thinned ones", () => {
      // GIVEN a live delta series of samples 1 apart, thinned many times over
      const builder = new TimestampDatasetsBuilderImpl(100);
      builder.applyAction({
        type: "update-series-config",
        seriesItems: [seriesItem("0", { path: "/topic.value.@delta" })],
      });
      appendLive(builder, "0", range(0, 5000));

      // THEN every plotted delta is still 1
      const data = builder.getCsvData()[0]!.data;
      expect(data.length).toBeLessThanOrEqual(100);
      expect(data.at(-1)!.x).toBe(4999);
      expect(new Set(data.slice(1).map((item) => item.y))).toEqual(new Set([1]));
    });

    it("keeps gaps of derived values when halving", () => {
      // GIVEN a derivative series where two samples share an x, so its derivative is a gap
      const builder = new TimestampDatasetsBuilderImpl(4);
      builder.applyAction({
        type: "update-series-config",
        seriesItems: [seriesItem("0", { path: "/topic.value.@derivative" })],
      });
      const xs = [0, 1, 2, 2, 3, 4];
      builder.applyAction({
        type: "append-current",
        series: key,
        items: xs.map((x, i) => ({ ...items([x])[0]!, y: i, value: i })),
      });

      // THEN the gap survives thinning
      const ys = builder.getCsvData()[0]!.data.map((item) => item.y);
      expect(ys.length).toBeLessThan(xs.length);
      expect(ys.slice(1).some(Number.isNaN)).toBe(true);
    });

    describe("statistics", () => {
      // A mostly flat signal with rare spikes, which thinning prefers, and some gaps
      const signal = (x: number) =>
        x % 97 === 5 ? NaN : x % 61 === 0 ? 50 : 10 + Math.sin(x) + ((x * 7919) % 13) / 13;
      const all = { min: -Infinity, max: Infinity };
      const count = 20_000;

      /** The same live data with and without thinning */
      const buildPair = (config: SeriesItem) =>
        [500, Infinity].map((budget) => {
          const builder = new TimestampDatasetsBuilderImpl(budget);
          builder.applyAction({ type: "update-series-config", seriesItems: [config] });
          for (let i = 0; i < count; i += 100) {
            builder.applyAction({
              type: "append-current",
              series: key,
              items: items(range(i, i + 100), signal),
            });
          }
          return builder;
        }) as [TimestampDatasetsBuilderImpl, TimestampDatasetsBuilderImpl];

      const expectSameStats = (
        thinned: TimestampDatasetsBuilderImpl,
        full: TimestampDatasetsBuilderImpl,
      ) => {
        const actual = thinned.getRangeStats(all)[0]!;
        const expected = full.getRangeStats(all)[0]!;
        expect(actual.count).toBe(expected.count);
        for (const stat of ["min", "max", "mean", "rms", "std"] as const) {
          expect(actual[stat]).toBeCloseTo(expected[stat], 8);
        }
      };

      it.each([
        ["values", {}],
        ["differences", { path: "/topic.value.@delta" }],
        ["smoothed values", { smoothing: 5 }],
      ])("measures %s over every sample, not the thinned ones", (_name, overrides) => {
        const [thinned, full] = buildPair(seriesItem("0", overrides));

        expect(thinned.getCsvData()[0]!.data.length).toBeLessThanOrEqual(500);
        expectSameStats(thinned, full);
      });

      it("counts what it can tell apart in a part of the time range", () => {
        const [thinned, full] = buildPair(seriesItem("0"));
        for (const builder of [thinned, full]) {
          builder.applyAction({ type: "shift-x", delta: 1000 });
        }

        const part = { min: 4000, max: 14_000 };
        const actual = thinned.getRangeStats(part)[0]!;
        const expected = full.getRangeStats(part)[0]!;
        expect(Math.abs(actual.count - expected.count)).toBeLessThan(200);
        expect(actual.mean).toBeCloseTo(expected.mean, 1);
      });

      it("still measures every sample after smoothing was on for a while", () => {
        const config = seriesItem("0");
        const [thinned, full] = buildPair(config);

        for (const smoothing of [5, undefined]) {
          thinned.applyAction({
            type: "update-series-config",
            seriesItems: [{ ...config, smoothing }],
          });
          thinned.getRangeStats(all);
        }

        expectSameStats(thinned, full);
      });

      it("measures a group whose row is on the other side of a gap", () => {
        const builder = new TimestampDatasetsBuilderImpl(4);
        builder.applyAction({ type: "update-series-config", seriesItems: [seriesItem("0")] });
        const ys = new Map([
          [0, 0],
          [1, 10],
          [2, NaN],
          [5, 1],
          [6, 2],
          [7, 3],
        ]);
        builder.applyAction({
          type: "append-current",
          series: key,
          items: items([...ys.keys()], (x) => ys.get(x)!),
        });

        // The samples at 1 and 5 are one group now, in the middle at 3
        expect(builder.getRangeStats({ min: 3, max: 3 })[0]).toMatchObject({ count: 2, max: 10 });
      });

      it("starts over when current data is reset", () => {
        const [thinned] = buildPair(seriesItem("0"));

        thinned.applyAction({ type: "reset-current", series: key });
        thinned.applyAction({ type: "append-current", series: key, items: items([1, 2, 3]) });

        expect(thinned.getRangeStats(all)[0]).toMatchObject({ count: 3, min: 1, max: 3, mean: 2 });
      });

      it("counts every sample in a histogram, at the right values", () => {
        const [thinned, full] = buildPair(seriesItem("0"));
        const analysis = { mode: "histogram", bins: 4 } as const;
        const bins = [thinned, full].map((builder) =>
          builder
            .getViewportDatasets({ ...viewport, analysis })
            .datasetsByConfigIndex[0]!.data.filter((_, i) => i % 2 === 1)
            .slice(0, 4)
            .map(({ y }) => y),
        );

        const sum = (counts: number[]) => counts.reduce((a, b) => a + b, 0);
        expect(sum(bins[0]!)).toBe(sum(bins[1]!));
        // 1 in 61 samples is a spike. Thinned rows alone would make it most of them.
        expect(bins[0]![3]! / count).toBeCloseTo(1 / 61, 1);
        expect(bins[0]![3]! / count).toBeLessThan(0.04);
      });

      it("flags the spectrum of thinned samples", () => {
        const [thinned, full] = buildPair(seriesItem("0"));
        const analysis = { mode: "fft" } as const;

        expect(thinned.getViewportDatasets({ ...viewport, analysis }).approximateSeries).toEqual([
          0,
        ]);
        expect(
          full.getViewportDatasets({ ...viewport, analysis }).approximateSeries,
        ).toBeUndefined();
        expect(thinned.getViewportDatasets(viewport).approximateSeries).toBeUndefined();
      });

      it("keeps a fast oscillation from showing up as a slow one in the spectrum", () => {
        // GIVEN a slow sine of amplitude 3 and a stronger fast one the thinned rows can't show
        const builder = new TimestampDatasetsBuilderImpl(500);
        builder.applyAction({ type: "update-series-config", seriesItems: [seriesItem("0")] });
        const wave = (x: number) =>
          3 * Math.sin(2 * Math.PI * 0.002 * x) + 5 * Math.sin(2 * Math.PI * 0.37 * x);
        for (let i = 0; i < count; i += 100) {
          builder.applyAction({
            type: "append-current",
            series: key,
            items: items(range(i, i + 100), wave),
          });
        }

        const { data } = builder.getViewportDatasets({ ...viewport, analysis: { mode: "fft" } })
          .datasetsByConfigIndex[0]!;

        // THEN only the slow one has a peak
        const highest = (points: typeof data) => Math.max(...points.map(({ y }) => y));
        const isSlow = ({ x }: { x: number }) => Math.abs(x - 0.002) < 0.0005;
        expect(highest(data.filter(isSlow))).toBeGreaterThan(2.5);
        expect(highest(data.filter(isSlow))).toBeLessThan(3.1);
        expect(highest(data.filter((point) => !isSlow(point)))).toBeLessThan(0.3);
      });
    });

    it("starts unthinned again after current data is reset", () => {
      const builder = new TimestampDatasetsBuilderImpl(100);
      builder.applyAction({ type: "update-series-config", seriesItems: [seriesItem("0")] });
      appendLive(builder, "0", range(0, 1000));
      builder.applyAction({ type: "reset-current", series: key });

      appendLive(builder, "0", range(0, 50));

      expect(builder.getCsvData()[0]!.data.map((item) => item.x)).toEqual(range(0, 50));
    });
  });

  it("keeps the detail of a scaled line in view", () => {
    // Values up to 0.001 on an axis from 0 to 300: below a pixel unless scaled
    const drawn = (transform?: SeriesItem["transform"]) => {
      const builder = build([seriesItem("0", { transform })]);
      const wave = (x: number) => ((x * 7) % 11) * 1e-4;
      builder.applyAction({
        type: "append-full",
        series: key,
        items: items(range(0, 5000), wave),
      });
      return builder.getViewportDatasets({
        size: { width: 300, height: 300 },
        bounds: { y: { min: 0, max: 300 } },
      }).datasetsByConfigIndex[0]!;
    };
    const scaled = drawn({ scale: 300_000, offset: 0 });
    expect(Math.max(...scaled.data.map(({ y }) => y))).toBe(1e-3);
    expect(scaled.data.length).toBeGreaterThan(drawn().data.length);
  });

  describe("dropouts", () => {
    const withDropout = [...range(0, 20), ...range(50, 70)];
    const drawnXs = (
      config: Partial<SeriesItem>,
      xs: number[],
      type: "append-full" | "append-current" = "append-full",
      width = 1000,
    ) => {
      const builder = build([seriesItem("0", config)]);
      builder.applyAction({ type, series: key, items: items(xs) });
      const result = builder.getViewportDatasets({ size: { width, height: 500 }, bounds: {} });
      return result.datasetsByConfigIndex[0]!.data.map(({ x }) => x);
    };

    it("breaks the line where messages stopped, in recorded and live data", () => {
      const expected = [...range(0, 20), NaN, ...range(50, 70)];
      const config = { breakAtDropouts: true };
      expect(drawnXs(config, withDropout)).toEqual(expected);
      expect(drawnXs(config, withDropout, "append-current")).toEqual(expected);
    });

    it("breaks a downsampled line too", () => {
      const xs = [...range(0, 2000), ...range(3000, 5000)];
      const drawn = drawnXs({ breakAtDropouts: true }, xs, "append-full", 300);
      expect(drawn.length).toBeLessThan(1000);
      const gaps = drawn.flatMap((x, i) => (Number.isNaN(x) ? [i] : []));
      expect(gaps).toHaveLength(1);
      expect(drawn[gaps[0]! - 1]).toBeLessThan(2000);
      expect(drawn[gaps[0]! + 1]).toBe(3000);
    });

    it("shows downsampled pieces between two gaps that are too narrow for a line", () => {
      const xs = [
        ...range(0, 1000).map((i) => i / 10),
        ...range(0, 20).map((i) => 130 + i / 100),
        ...range(1600, 2600).map((i) => i / 10),
      ];
      const drawn = (config: Partial<SeriesItem>) => {
        const builder = build([seriesItem("0", config)]);
        builder.applyAction({ type: "append-full", series: key, items: items(xs) });
        const size = { width: 500, height: 500 };
        return builder.getViewportDatasets({ size, bounds: {} }).datasetsByConfigIndex[0]!;
      };
      const { data, pointRadius } = drawn({ breakAtDropouts: true });
      const isShown = (pointRadius as number[]).map((radius) => radius > 0);
      expect(isShown).toEqual(data.map(({ x }) => x >= 130 && x < 131));
      expect(isShown).toContain(true);
      expect(drawn({ breakAtDropouts: false }).pointRadius).toBe(0);
    });

    it("keeps the line whole when turned off or without lines", () => {
      expect(drawnXs({ breakAtDropouts: false }, withDropout)).toEqual(withDropout);
      expect(drawnXs({ breakAtDropouts: true, showLine: false }, withDropout)).toEqual(withDropout);
    });
  });

  it("gives a shading series spans instead of points", () => {
    // GIVEN a condition that turns true at 2 s, and a series that goes on until 9 s
    const builder = build([seriesItem("0", { drawAs: "shade" }), seriesItem("1")]);
    const other = "1" as SeriesConfigKey;
    builder.applyAction({ type: "append-full", series: key, items: items([1, 2], (x) => x - 1) });
    builder.applyAction({ type: "append-full", series: other, items: items([1, 9]) });

    const [shading, line] = builder.getViewportDatasets(viewport).datasetsByConfigIndex;

    expect(shading!.data).toEqual([]);
    expect(shading!.shadeSpans).toMatchObject([{ start: 2, end: 9 }]);
    expect(line!.data).toHaveLength(2);
    expect(line!.shadeSpans).toBeUndefined();
  });

  it("unwraps angles, also before a derivative and across gaps", () => {
    // GIVEN an angle turning 1 rad/s, wrapped to -pi..pi, with a gap
    const wrapped = (x: number) => (x === 5 ? NaN : Math.atan2(Math.sin(x), Math.cos(x)));
    const builder = build([
      seriesItem("0", { path: "/topic.value.@unwrap" }),
      seriesItem("1", { path: "/topic.value.@unwrap.@derivative" }),
    ]);
    for (const series of ["0", "1"] as SeriesConfigKey[]) {
      builder.applyAction({ type: "append-full", series, items: items(range(0, 10), wrapped) });
      builder.getViewportDatasets(viewport);
      builder.applyAction({
        type: "append-current",
        series,
        items: items(range(10, 20), wrapped),
      });
    }

    // THEN it grows steadily and its derivative has no spikes
    const [angle, rate] = builder.getCsvData().map(({ data }) => data.map(({ y }) => y));
    expect(angle).toHaveLength(20);
    expect(angle![5]).toBeNaN();
    expect(angle!.map((y) => Math.round(y * 1e6) / 1e6)).toEqual(
      range(0, 20).map((x) => (x === 5 ? NaN : x)),
    );
    const rates = rate!.filter((y) => !Number.isNaN(y));
    expect(rates).toHaveLength(17);
    for (const y of rates) {
      expect(y).toBeCloseTo(1);
    }
  });

  it("averages each sample with the samples before it", () => {
    // GIVEN five samples smoothed over 3 samples
    const builder = build([seriesItem("0", { smoothing: 3 })]);
    builder.applyAction({ type: "append-full", series: key, items: items([1, 2, 3, 4, 5]) });

    // THEN the window grows to 3 samples and then slides
    const data = builder.getCsvData()[0]!.data;
    expect(data.map((item) => item.y)).toEqual([1, 1.5, 2, 3, 4]);
    expect(data.map((item) => item.value)).toEqual([1, 1.5, 2, 3, 4]);
  });

  it("averages everything so far with a window too large to allocate", () => {
    const builder = build([seriesItem("0", { smoothing: 1e308 })]);
    builder.applyAction({ type: "append-full", series: key, items: items([1, 2, 3, 4, 5]) });

    const data = builder.getCsvData()[0]!.data;
    expect(data.map((item) => item.y)).toEqual([1, 1.5, 2, 2.5, 3]);
  });

  it.each(["rms", "stdDev", "outliers"] as const)(
    "computes the rolling %s from each window's samples",
    (rollingFunction) => {
      // GIVEN noisy samples far from zero, with a spike and a gap
      const curve = (x: number) =>
        x === 150 ? NaN : 5e6 + Math.sin(x * 12.9898) + (x % 17 === 0 ? 1e4 : 0);
      for (const size of [4, 5]) {
        const builder = build([seriesItem("0", { smoothing: size, rollingFunction })]);
        for (let start = 0; start < 250; start += 50) {
          builder.applyAction({
            type: "append-full",
            series: key,
            items: items(range(start, start + 50), curve),
          });
          builder.getViewportDatasets(viewport);
        }
        builder.applyAction({
          type: "append-current",
          series: key,
          items: items(range(250, 300), curve),
        });

        // WHEN compared with computing every window from scratch
        const median = (values: number[]) => {
          const sorted = values.toSorted((a, b) => a - b);
          const mid = sorted.length / 2;
          return (sorted[Math.ceil(mid) - 1]! + sorted[Math.floor(mid)]!) / 2;
        };
        const expected = range(0, 300).map((x) => {
          if (x === 150) {
            return NaN;
          }
          const start = Math.max(x - size + 1, x > 150 ? 151 : 0);
          const values = range(start, x + 1).map(curve);
          const mean = values.reduce((sum, y) => sum + y, 0) / values.length;
          switch (rollingFunction) {
            case "rms":
              return Math.sqrt(values.reduce((sum, y) => sum + y * y, 0) / values.length);
            case "stdDev":
              return values.length > 1
                ? Math.sqrt(values.reduce((sum, y) => sum + (y - mean) ** 2, 0) / values.length)
                : NaN;
            case "outliers": {
              const mid = median(values);
              const spread = median(values.map((y) => Math.abs(y - mid)));
              return Math.abs(curve(x) - mid) > 3 * 1.4826 * spread ? mid : curve(x);
            }
          }
        });

        // THEN they match
        const ys = builder.getCsvData()[0]!.data.map(({ y }) => y);
        expect(ys).toHaveLength(300);
        const errors = ys.map((y, x) => Math.abs(y - expected[x]!));
        expect(errors.map(Number.isNaN)).toEqual(expected.map(Number.isNaN));
        // Leftovers of the spikes stay far below the noise
        expect(Math.max(...errors.filter((error) => !Number.isNaN(error)))).toBeLessThan(1e-4);
      }
    },
  );

  it("replaces a spike with the median and keeps the samples around it", () => {
    const builder = build([seriesItem("0", { smoothing: 5, rollingFunction: "outliers" })]);
    const ys = [1, 2, 1, 2, 90, 1, 2, 1];
    builder.applyAction({
      type: "append-full",
      series: key,
      items: items(range(0, 8), (x) => ys[x]!),
    });
    expect(builder.getCsvData()[0]!.data.map(({ y }) => y)).toEqual([1, 2, 1, 2, 2, 1, 2, 1]);
  });

  it("gives the plotted value at a time for derived series only", () => {
    // GIVEN a moving-average series, a derivative series and a raw series
    const builder = build([
      seriesItem("0", { smoothing: 3 }),
      seriesItem("1", { path: "/topic.value.@derivative" }),
      seriesItem("2"),
    ]);
    for (const series of ["0", "1", "2"]) {
      builder.applyAction({
        type: "append-full",
        series: series as SeriesConfigKey,
        items: items([1, 2, 3, 4, 5], (x) => x * x),
      });
    }

    // WHEN asking for the values at 4.5 s
    const values = builder.getDerivedValuesAt(4.5);

    // THEN the average and derivative of the last sample at or before it are given, raw is left out
    expect(values).toEqual([(4 + 9 + 16) / 3, 16 - 9]);
    expect(2 in values).toBe(false);
    // and before any data, or at the derivative's first sample, there is no value
    expect(builder.getDerivedValuesAt(0.5)).toEqual([]);
    expect(builder.getDerivedValuesAt(1)[1]).toBeUndefined();
  });

  it("spans the data of the enabled series", () => {
    const other = "1" as SeriesConfigKey;
    const builder = build([seriesItem("0"), seriesItem("1"), seriesItem("2", { enabled: false })]);
    expect(builder.getDataXRange()).toBeUndefined();

    builder.applyAction({ type: "append-full", series: key, items: items([5]) });
    // a single sample still gets a span
    expect(builder.getDataXRange()).toEqual({ min: 4.5, max: 5.5 });

    builder.applyAction({ type: "append-full", series: other, items: items([7, 9]) });
    builder.applyAction({
      type: "append-full",
      series: "2" as SeriesConfigKey,
      items: items([0, 100]),
    });
    expect(builder.getDataXRange()).toEqual({ min: 5, max: 9 });
  });

  it("returns only the samples inside the requested x range", () => {
    const builder = build([seriesItem("0", { smoothing: 2 })]);
    builder.applyAction({ type: "append-full", series: key, items: items([1, 2, 3, 4, 5]) });

    const data = builder.getCsvData({ min: 2, max: 4 })[0]!.data;

    expect(data.map((item) => item.x)).toEqual([2, 3, 4]);
    // Derived values still use the samples before the range
    expect(data.map((item) => item.y)).toEqual([1.5, 2.5, 3.5]);
  });

  it("restarts the moving average window after a line break", () => {
    // GIVEN a NaN line break between two runs, smoothed over 2 samples
    const ys = [10, 20, NaN, 1, 3];
    const builder = build([seriesItem("0", { smoothing: 2 })]);
    builder.applyAction({
      type: "append-full",
      series: key,
      items: items([0, 1, 2, 3, 4], (x) => ys[x]!),
    });

    // WHEN reading the derived values
    // THEN the second run does not mix in values from the first
    expect(builder.getCsvData()[0]!.data.map((item) => item.y)).toEqual([10, 15, NaN, 1, 2]);
  });

  it.each([
    ["mean", [0, NaN, 0, 1 / 2, 2 / 3, 1]],
    ["rms", [0, NaN, 0, Math.sqrt(1 / 2), Math.sqrt(2 / 3), 1]],
    ["stdDev", [NaN, NaN, NaN, 1 / 2, Math.sqrt(2 / 9), 0]],
  ] as const)("restarts the rolling %s after an infinite sample", (rollingFunction, expected) => {
    // GIVEN the logarithm of 1, 0, 1, e, e, e
    const ys = [0, -Infinity, 0, 1, 1, 1];
    const builder = build([seriesItem("0", { smoothing: 3, rollingFunction })]);
    builder.applyAction({
      type: "append-full",
      series: key,
      items: items(range(0, 6), (x) => ys[x]!),
    });

    // WHEN smoothed over 3 samples
    const actual = builder.getCsvData()[0]!.data.map((item) => item.y);

    // THEN only the infinite sample is a gap
    expect(actual.map((y) => Number(y.toFixed(6)))).toEqual(
      expected.map((y) => Number(y.toFixed(6))),
    );
  });

  it("keeps integrating over an infinite sample", () => {
    const ys = [1, 1, -Infinity, 1, 1];
    const builder = build([seriesItem("0", { path: "/topic.value.@integral" })]);
    builder.applyAction({
      type: "append-full",
      series: key,
      items: items(range(0, 5), (x) => ys[x]!),
    });
    expect(builder.getCsvData()[0]!.data.map((item) => item.y)).toEqual([NaN, 1, NaN, 3, 4]);
  });

  it("measures the plotted values between two times without building export rows", () => {
    // GIVEN preloaded and live rows of a smoothed series, one that is off and one that ends early
    const builder = build([
      seriesItem("0", { smoothing: 2 }),
      seriesItem("1", { enabled: false }),
      seriesItem("2"),
    ]);
    builder.applyAction({ type: "append-full", series: key, items: items([1, 2, 3]) });
    builder.applyAction({ type: "append-current", series: key, items: items([4, 5]) });
    for (const other of ["1", "2"]) {
      builder.applyAction({
        type: "append-full",
        series: other as SeriesConfigKey,
        items: items([1]),
      });
    }
    const getCsvData = vi.spyOn(builder, "getCsvData");

    // WHEN 2 s to 4 s is measured
    const stats = builder.getRangeStats({ min: 2, max: 4 });

    // THEN the averages 1.5, 2.5 and 3.5 count
    expect(stats).toEqual([
      {
        configIndex: 0,
        count: 3,
        min: 1.5,
        max: 3.5,
        mean: 2.5,
        rms: Math.sqrt((1.5 ** 2 + 2.5 ** 2 + 3.5 ** 2) / 3),
        std: Math.sqrt(2 / 3),
      },
    ]);
    expect(getCsvData).not.toHaveBeenCalled();
  });

  it("extends cached derived values on append like a full recompute", () => {
    // GIVEN a derivative with smoothing, loaded in several batches with redraws in between
    const config = [seriesItem("0", { path: "/topic.value.@derivative", smoothing: 4 })];
    const curve = (x: number) => x * x + (x % 7 === 0 ? NaN : 0);
    const incremental = build(config);
    for (let start = 0; start < 100; start += 10) {
      incremental.applyAction({
        type: "append-full",
        series: key,
        items: items(range(start, start + 10), curve),
      });
      incremental.getViewportDatasets(viewport);
    }
    incremental.applyAction({
      type: "append-current",
      series: key,
      items: items(range(100, 105), curve),
    });

    // WHEN compared with loading everything at once
    const once = build(config);
    once.applyAction({ type: "append-full", series: key, items: items(range(0, 100), curve) });
    once.applyAction({ type: "append-current", series: key, items: items(range(100, 105), curve) });

    // THEN derived values, tooltips and CSV match
    expect(incremental.getCsvData()).toEqual(once.getCsvData());
    expect(incremental.getViewportDatasets(viewport)).toEqual(once.getViewportDatasets(viewport));
  });

  it("recomputes derived values when the config changes", () => {
    // GIVEN a delta series
    const builder = build([seriesItem("0", { path: "/topic.value.@delta" })]);
    builder.applyAction({
      type: "append-full",
      series: key,
      items: items([0, 1, 3], (x) => x * 2),
    });
    expect(builder.getCsvData()[0]!.data.map((item) => item.value)).toEqual([null, 2, 4]);

    // WHEN the modifier changes, and then is removed
    // THEN the cached values are recomputed each time
    builder.applyAction({
      type: "update-series-config",
      seriesItems: [seriesItem("0", { path: "/topic.value.@timedelta" })],
    });
    expect(builder.getCsvData()[0]!.data.map((item) => item.value)).toEqual([null, 1, 2]);

    builder.applyAction({ type: "update-series-config", seriesItems: [seriesItem("0")] });
    expect(builder.getCsvData()[0]!.data.map((item) => item.value)).toEqual([0, 2, 6]);
  });

  it("puts earlier history read around the playhead first in front, and later after", () => {
    // GIVEN receive-time batches around the playhead, then an earlier and a later window
    const builder = build([seriesItem("0")]);
    for (const batch of [[5, 6], [7], [2, 3], [4], [8, 9], [0, 1]]) {
      builder.applyAction({ type: "append-full", series: key, items: items(batch) });
    }

    // THEN the rows are in time order
    const data = builder.getCsvData()[0]!.data;
    expect(data.map((item) => item.x)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  });

  it("merges out-of-order header stamp batches into sorted order", () => {
    // GIVEN header stamp batches that overlap and arrive out of order
    const builder = build([seriesItem("0", { timestampMethod: "headerStamp" })]);
    for (const batch of [
      [5, 1, 3],
      [2, 9],
      [0, 4, 4.5],
      [10, 3],
    ]) {
      builder.applyAction({ type: "append-full", series: key, items: items(batch) });
    }

    // THEN the rows are sorted, with every row's receive time and header stamp kept together
    const data = builder.getCsvData()[0]!.data;
    expect(data.map((item) => item.x)).toEqual([0, 1, 2, 3, 3, 4, 4.5, 5, 9, 10]);
    for (const item of data) {
      expect(item.receiveTime).toEqual({ sec: item.x, nsec: 0 });
      expect(item.headerStamp).toEqual({ sec: item.x, nsec: 1 });
    }
  });

  it("merges header stamp current data and drops what full data covers", () => {
    // GIVEN out-of-order current header stamp batches
    const builder = build([seriesItem("0", { timestampMethod: "headerStamp" })]);
    builder.applyAction({ type: "append-current", series: key, items: items([6, 4, 8]) });
    builder.applyAction({ type: "append-current", series: key, items: items([7, 5]) });
    // THEN they are merged in order
    expect(builder.getCsvData()[0]!.data.map((item) => item.x)).toEqual([4, 5, 6, 7, 8]);

    // WHEN full data up to x=6 arrives
    // THEN current rows it covers are dropped
    builder.applyAction({ type: "append-full", series: key, items: items([0, 6, 3]) });
    expect(builder.getCsvData()[0]!.data.map((item) => item.x)).toEqual([0, 3, 6, 7, 8]);
  });

  it("flags derived values when a late header stamp forces recomputation after thinning", () => {
    const builder = new TimestampDatasetsBuilderImpl(6);
    const derived = seriesItem("0", {
      timestampMethod: "headerStamp",
      path: "/topic.value.@delta",
    });
    const plain = seriesItem("1", { timestampMethod: "headerStamp" });
    builder.applyAction({ type: "update-series-config", seriesItems: [derived, plain] });
    const firstBatch = items(range(0, 16));
    builder.applyAction({ type: "append-current", series: key, items: firstBatch });
    expect(builder.getCsvData()[0]!.data.length).toBeLessThan(firstBatch.length);
    expect(builder.getViewportDatasets(viewport).approximateSeries).toBeUndefined();

    builder.applyAction({ type: "append-current", series: key, items: items([5.5]) });
    expect(builder.getViewportDatasets(viewport).approximateSeries).toEqual([0]);

    builder.applyAction({
      type: "update-series-config",
      seriesItems: [{ ...derived, configIndex: 1 }],
    });
    expect(builder.getViewportDatasets(viewport).approximateSeries).toEqual([1]);

    builder.applyAction({ type: "reset-current", series: key });
    expect(builder.getViewportDatasets(viewport).approximateSeries).toBeUndefined();
  });

  it("flags smoothing enabled after live samples have already been thinned", () => {
    const builder = new TimestampDatasetsBuilderImpl(6);
    const config = seriesItem("0");
    builder.applyAction({ type: "update-series-config", seriesItems: [config] });
    builder.applyAction({ type: "append-current", series: key, items: items(range(0, 12)) });
    expect(builder.getViewportDatasets(viewport).approximateSeries).toBeUndefined();

    builder.applyAction({
      type: "update-series-config",
      seriesItems: [{ ...config, smoothing: 3 }],
    });
    expect(builder.getViewportDatasets(viewport).approximateSeries).toEqual([0]);
  });

  it("keeps original values that are not the plotted number", () => {
    // GIVEN values that are strings, bigints, gaps and plain numbers, without header stamps
    const builder = build([seriesItem("0")]);
    builder.applyAction({
      type: "append-full",
      series: key,
      items: [
        { x: 0, y: 1, value: "1", receiveTime: { sec: 0, nsec: 0 } },
        { x: 1, y: 2, value: 2n, receiveTime: { sec: 1, nsec: 0 } },
        { x: 2, y: NaN, value: null, receiveTime: { sec: 2, nsec: 0 } },
        { x: 3, y: 4, value: 4, receiveTime: { sec: 3, nsec: 0 } },
      ],
    });

    // WHEN exported
    const data = builder.getCsvData()[0]!.data;

    // THEN each original value and the missing header stamps come back unchanged
    expect(data.map((item) => item.value)).toEqual(["1", 2n, null, 4]);
    expect(data.map((item) => item.headerStamp)).toEqual([
      undefined,
      undefined,
      undefined,
      undefined,
    ]);
  });

  it("downsamples each series with its own budget and keeps spikes", () => {
    // GIVEN ten dense series, each with one spike
    const numSeries = 10;
    const builder = build(range(0, numSeries).map((i) => seriesItem(String(i))));
    for (let i = 0; i < numSeries; i++) {
      builder.applyAction({
        type: "append-full",
        series: String(i) as SeriesConfigKey,
        items: items(range(0, 100_000), (x) => (x === 50_000 + i ? 10 : x % 2 === 0 ? 1 : -1)),
      });
    }

    // WHEN drawn at 1500px
    const datasets = builder.getViewportDatasets({
      ...viewport,
      size: { width: 1500, height: 500 },
    }).datasetsByConfigIndex;

    // THEN every series gets the full pixel budget (not a tenth of a shared one) and its spike
    for (let i = 0; i < numSeries; i++) {
      const data = datasets[i]!.data;
      expect(data.length).toBeGreaterThan(1000);
      expect(data.length).toBeLessThanOrEqual(2000);
      expect(data).toContainEqual({ x: 50_000 + i, y: 10, value: 10 });
      expect(datasets[i]!.pointRadius).toBe(0);
    }
  });

  it("keeps one point on either side of the zoomed range", () => {
    // GIVEN 100 points
    const builder = build([seriesItem("0")]);
    builder.applyAction({ type: "append-full", series: key, items: items(range(0, 100)) });

    // WHEN zoomed to x 10.5..20
    const data = builder.getViewportDatasets({
      ...viewport,
      bounds: { x: { min: 10.5, max: 20 } },
    }).datasetsByConfigIndex[0]!.data;

    // THEN the points in view plus one on each side are drawn
    expect(data.map((item) => item.x)).toEqual(range(10, 22));
  });

  it("plots the spectrum of the samples in the analyzed time range", () => {
    // GIVEN a 5 Hz sine sampled at 100 Hz for 2 s, then a 20 Hz sine for 2 s
    const builder = build([seriesItem("0")]);
    const xs = range(0, 400).map((i) => i / 100);
    builder.applyAction({
      type: "append-full",
      series: key,
      items: items(xs, (x) => Math.sin(2 * Math.PI * (x < 2 ? 5 : 20) * x)),
    });

    // WHEN analyzing only the first two seconds
    const dataset = builder.getViewportDatasets({
      ...viewport,
      analysis: { mode: "fft", timeRange: { min: 0, max: 1.99 } },
    }).datasetsByConfigIndex[0]!;

    // THEN the peak is at 5 Hz and the tooltip names the frequency
    const peak = dataset.data.reduce((a, b) => (b.y > a.y ? b : a));
    expect(peak.x).toBeCloseTo(5, 0);
    expect(peak.value).toMatch(/ @ 5(\.\d+)? Hz$/);
    expect(dataset.showLine).toBe(true);
    expect(dataset.pointRadius).toBe(0);
  });

  it("plots a histogram outline with the requested bin count", () => {
    const builder = build([seriesItem("0")]);
    builder.applyAction({
      type: "append-full",
      series: key,
      items: items([1, 2, 3, 4], (x) => (x < 3 ? -1 : 1)),
    });

    const data = builder.getViewportDatasets({
      ...viewport,
      analysis: { mode: "histogram", bins: 2 },
    }).datasetsByConfigIndex[0]!.data;

    expect(data.map(({ x, y }) => [x, y])).toEqual([
      [-1, 0],
      [-1, 2],
      [0, 2],
      [0, 2],
      [1, 2],
      [1, 0],
    ]);
    expect(data[1]!.value).toBe("2 in [-1, 0]");
  });

  it("keeps the analysis when an append changes no data", () => {
    const builder = build([seriesItem("0")]);
    builder.applyAction({ type: "append-full", series: key, items: items(range(0, 50)) });
    const analysis = { mode: "histogram" as const };
    vi.mocked(computeHistogram).mockClear();

    builder.getViewportDatasets({ ...viewport, analysis });
    builder.applyAction({ type: "append-current", series: key, items: [] });
    builder.getViewportDatasets({ ...viewport, analysis });
    expect(computeHistogram).toHaveBeenCalledTimes(1);

    builder.applyAction({ type: "append-current", series: key, items: items([60]) });
    builder.getViewportDatasets({ ...viewport, analysis });
    expect(computeHistogram).toHaveBeenCalledTimes(2);
  });

  it("keeps every histogram corner when there are more bins than pixels", () => {
    const builder = build([seriesItem("0")]);
    builder.applyAction({ type: "append-full", series: key, items: items(range(0, 2000)) });

    const data = builder.getViewportDatasets({
      size: { width: 100, height: 100 },
      bounds: {},
      analysis: { mode: "histogram", bins: 500 },
    }).datasetsByConfigIndex[0]!.data;

    expect(data).toHaveLength(2 * 500 + 2);
  });

  it("sends only the visible part of a histogram, plus one point on either side", () => {
    // GIVEN 4 bins over 0..4: edges 0, 1, 2, 3, 4
    const builder = build([seriesItem("0")]);
    builder.applyAction({ type: "append-full", series: key, items: items([0, 1, 2, 3, 4]) });

    // WHEN zoomed to the third bin
    const data = builder.getViewportDatasets({
      size: { width: 100, height: 100 },
      bounds: { x: { min: 2.2, max: 2.8 } },
      analysis: { mode: "histogram", bins: 4 },
    }).datasetsByConfigIndex[0]!.data;

    // THEN only that bin's top is sent; its corners reach past both view edges
    expect(data.map(({ x }) => x)).toEqual([2, 3]);
    expect(data).toHaveLength(2);
  });
});
