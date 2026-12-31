// SPDX-License-Identifier: MPL-2.0

import classes from "./DetailTable.module.css";
import { splitNumber } from "./detailRows";
import type { DetailRow } from "./types";

/** Room for the decimals of rounded numbers, so that fewer of them don't move the points */
const MIN_FRACTION_CH = 4;

/** Names and values, with the decimal points of all numbers in one line */
export function DetailTable({
  rows,
  isExact,
}: {
  rows: readonly DetailRow[];
  /** Numbers as recorded, not rounded */
  isExact?: boolean;
}): React.JSX.Element {
  const cells = rows.map(({ key, value }) => ({
    key,
    value: typeof value === "number" ? splitNumber(value, { isExact }) : (value ?? "…"),
  }));
  const longest = Math.max(
    0,
    ...cells.map(({ value }) => (typeof value === "string" ? 0 : value.fraction.length)),
  );
  const fractionWidth = longest === 0 ? 0 : Math.max(MIN_FRACTION_CH, longest);
  return (
    <table className={classes.table}>
      <tbody>
        {cells.map(({ key, value }, index) => (
          <tr key={index}>
            <th scope="row">{key}</th>
            <td>
              {typeof value === "string" ? (
                value
              ) : (
                <>
                  {value.whole}
                  <span className={classes.fraction} style={{ width: `${fractionWidth}ch` }}>
                    {value.fraction}
                  </span>
                </>
              )}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
