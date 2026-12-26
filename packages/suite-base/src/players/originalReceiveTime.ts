// SPDX-License-Identifier: MPL-2.0

import { fromNanoSec, Time, toNanoSec } from "@foxglove/rostime";

import type { Immutable } from "@digitalis/suite";

import type { MessageEvent } from "./types";

/**
 * When a message was received, before its time was shifted to line up compared recordings. Its
 * stamps are not shifted, so compare them with this time.
 */
export function originalReceiveTime({
  receiveTime,
  timeShiftSec,
}: Immutable<Pick<MessageEvent, "receiveTime" | "timeShiftSec">>): Time {
  return timeShiftSec == undefined || timeShiftSec === 0
    ? receiveTime
    : fromNanoSec(toNanoSec(receiveTime) - BigInt(Math.round(timeShiftSec * 1e9)));
}
