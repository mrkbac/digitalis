// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

/** Which side of the cursor the tooltip is on, along one axis */
export type TooltipSide = "after" | "before";

/**
 * Where a tooltip goes along one axis. It stays on its side of the cursor for as long as it fits
 * there, so it doesn't flip back and forth, and never lies under the cursor unless neither side has
 * room.
 */
export function placeTooltipAxis({
  cursor,
  size,
  end,
  offset,
  side,
}: {
  cursor: number;
  size: number;
  /** Size of the window */
  end: number;
  offset: number;
  /** The side it is on now */
  side: TooltipSide;
}): { side: TooltipSide; start: number } {
  const fits = { after: cursor + offset + size <= end, before: cursor - offset - size >= 0 };
  const other = side === "after" ? "before" : "after";
  const next = fits[side] || !fits[other] ? side : other;
  if (!fits[next]) {
    return { side: next, start: Math.max(0, end - size) };
  }
  return { side: next, start: next === "after" ? cursor + offset : cursor - offset - size };
}
