// SPDX-License-Identifier: MPL-2.0

import type { Dataset } from "../types";
import type { Datum, OriginalValue } from "./datum";

/**
 * A dataset with its points in columns, to pass it between threads. Points as objects are copied
 * one by one at every hop, which takes longer than downsampling them; columns are handed over as
 * they are.
 */
export type PackedDataset = Omit<Dataset, "data"> & {
  points: {
    x: Float64Array<ArrayBuffer>;
    y: Float64Array<ArrayBuffer>;
    /** Left out when every value is the plotted y, as for plain numbers */
    values?: OriginalValue[];
  };
};

/** The buffers of `datasets` to hand over instead of copying them */
export function packedBuffers(
  datasets: readonly (Dataset | PackedDataset | undefined)[],
): ArrayBuffer[] {
  return datasets.flatMap((dataset) =>
    dataset && "points" in dataset ? [dataset.points.x.buffer, dataset.points.y.buffer] : [],
  );
}

/** For points that are only `x`, `y` and `value`: other fields are lost */
export function packDataset({ data, ...style }: Dataset): PackedDataset {
  const x = new Float64Array(data.length);
  const y = new Float64Array(data.length);
  let isPlain = true;
  for (let i = 0; i < data.length; i++) {
    const datum = data[i]!;
    x[i] = datum.x;
    y[i] = datum.y;
    isPlain &&= Object.is(datum.value, datum.y);
  }
  const values = isPlain ? undefined : (data as Datum[]).map((datum) => datum.value);
  return { ...style, points: { x, y, values } };
}

export function unpackDataset(dataset: Dataset | PackedDataset): Dataset {
  if (!("points" in dataset)) {
    return dataset;
  }
  const {
    points: { x, y, values },
    ...style
  } = dataset;
  const data = new Array<Pick<Datum, "x" | "y" | "value">>(x.length);
  for (let i = 0; i < x.length; i++) {
    data[i] = { x: x[i]!, y: y[i]!, value: values ? values[i]! : y[i]! };
  }
  return { ...style, data };
}
