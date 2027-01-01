// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { evaluateExpression } from "./expression";
import { applyModifier } from "./modifiers";
import { MessagePath } from "./types";
import { toNumber } from "./values";

const TURN = 2 * Math.PI;

/**
 * `.@unwrap`: the angle (radians) moved by whole turns to within half a turn of `previous`, the
 * unwrapped angle before it.
 */
function unwrapAngle(angle: number, previous: number | undefined): number {
  return previous == undefined ? angle : angle - TURN * Math.round((angle - previous) / TURN);
}

/** What a time-series modifier remembers of the samples before. */
export type StreamState = {
  hasPrev: boolean;
  prevX: number;
  prevY: number;
  integral: number;
  /** The last sample that counted for the integral */
  last?: { x: number; y: number };
  /** last unwrapped angle, kept across gaps so turns are not lost */
  unwrapped?: number;
};

export function newStreamState(): StreamState {
  return { hasPrev: false, prevX: 0, prevY: 0, integral: 0 };
}

/** Continues `state` at x values that are `delta` smaller from now on */
export function shiftStreamX(state: StreamState, delta: number): void {
  state.prevX -= delta;
  if (state.last) {
    state.last = { ...state.last, x: state.last.x - delta };
  }
}

/**
 * Applies a time-series modifier like `.@delta`, and the functions and math after it, to the samples
 * [from, to) of `ys` at `xs` seconds and writes the results to `out`. NaN where there is none: at
 * the first sample, or at and right after a NaN sample (a gap). `state` continues over calls.
 */
export function applyStreamModifier(
  state: StreamState,
  path: Readonly<Pick<MessagePath, "modifier" | "unwrapFirst" | "modifiersAfter" | "mathAfter">>,
  xs: ArrayLike<number>,
  ys: ArrayLike<number>,
  from: number,
  to: number,
  out: { [index: number]: number },
): void {
  const { modifier, unwrapFirst, modifiersAfter = [], mathAfter } = path;
  const isUnwrapped = unwrapFirst === true || modifier === "unwrap";
  for (let i = from; i < to; i++) {
    const x = xs[i]!;
    let y = ys[i]!;
    if (isUnwrapped && Number.isFinite(y)) {
      y = unwrapAngle(y, state.unwrapped);
      state.unwrapped = y;
    }
    const valid = !Number.isNaN(x) && !Number.isNaN(y);
    let result = Number.NaN;
    if (valid) {
      switch (modifier) {
        case "derivative":
          result =
            state.hasPrev && x !== state.prevX ? (y - state.prevY) / (x - state.prevX) : Number.NaN;
          break;
        case "delta":
          result = state.hasPrev ? y - state.prevY : Number.NaN;
          break;
        case "timedelta":
          result = state.hasPrev ? x - state.prevX : Number.NaN;
          break;
        case "integral":
          // Trapezoids from one finite sample to the next, whatever lies between them. The total
          // starts at 0 with the first one, which has no value of its own.
          if (Number.isFinite(x) && Number.isFinite(y)) {
            const { last } = state;
            const total = last ? state.integral + ((y + last.y) / 2) * (x - last.x) : 0;
            if (Number.isFinite(total)) {
              state.integral = total;
              state.last = { x, y };
              result = last ? total : Number.NaN;
            }
          }
          break;
        case "unwrap":
          result = y;
          break;
      }
    }
    for (const after of modifiersAfter) {
      const modified = Number.isNaN(result) ? result : applyModifier(result, after);
      result = toNumber(modified) ?? Number.NaN;
    }
    if (mathAfter && !Number.isNaN(result)) {
      const value = evaluateExpression(mathAfter, "", result);
      result = typeof value === "boolean" ? Number(value) : (toNumber(value) ?? Number.NaN);
    }
    state.hasPrev = valid;
    state.prevX = x;
    state.prevY = y;
    out[i] = result;
  }
}
