// SPDX-License-Identifier: MPL-2.0

import * as _ from "lodash-es";

/**
 * A number to show centered. `before` and `after` take up room but are not visible: with them the
 * last digit has the same place whatever the sign and the number of digits.
 */
export type SteadyReading = {
  before: string;
  text: string;
  after: string;
  /** About how many digits wide it is, with the room it keeps free */
  width: number;
};

type Options = {
  /** The range the value usually stays in; it sets how much room is kept free */
  min: number;
  max: number;
  decimals: number;
  suffix?: string;
};

/** Signs and separators take about half the room of a digit. */
const textWidth = (text: string) =>
  Array.from(text).reduce((sum, char) => sum + (/\p{Nd}/u.test(char) ? 1 : 0.5), 0);

/** Creating a formatter takes far longer than formatting, and gauges do several per message */
const numberFormat = _.memoize(
  (decimals: number) =>
    new Intl.NumberFormat(undefined, {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
      // Some languages write 1234 but 12.345, which would move the digits
      useGrouping: "always",
    }),
);

export function steadyReading(
  value: number,
  { min, max, decimals, suffix = "" }: Options,
): SteadyReading {
  const format = (number: number) => numberFormat(decimals).format(Math.abs(number));
  const digits = format(value);
  // Room for every value below the limits. The limit itself can have a digit more (100 %), which
  // then sticks out: keeping room for it would leave all other values off center.
  const limit = Math.max(Math.abs(min), Math.abs(max));
  const integerDigits = Math.max(1, Math.ceil(Math.log10(limit)));
  const room = format(10 ** integerDigits - 1);
  // What rounds to zero has no sign
  const sign = Number(value.toFixed(decimals)) < 0 ? "-" : "";

  const before = room.slice(0, Math.max(0, room.length - digits.length));
  const text = `${sign}${digits}${suffix}`;
  // What sticks out on the left is repeated on the right, so that the center stays the same
  const after = digits.slice(0, Math.max(0, digits.length - room.length)) + sign;
  return { before, text, after, width: textWidth(before + text + after) };
}

/** The content of a centered text whose digits have equal width, in HTML or in an SVG. */
export function SteadyText({
  reading: { before, text, after },
  as: Part,
}: {
  reading: SteadyReading;
  as: "span" | "tspan";
}): React.JSX.Element {
  return (
    <>
      {before && (
        <Part aria-hidden style={{ visibility: "hidden" }}>
          {before}
        </Part>
      )}
      {text}
      {after && (
        <Part aria-hidden style={{ visibility: "hidden" }}>
          {after}
        </Part>
      )}
    </>
  );
}

/** Equal width for every digit, and no shapes that depend on the characters next to them. */
export const STEADY_DIGITS = {
  fontVariantNumeric: "tabular-nums",
  fontFeatureSettings: '"calt" 0',
  fontKerning: "none",
} as const satisfies React.CSSProperties;
