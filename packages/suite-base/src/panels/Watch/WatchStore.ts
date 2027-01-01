// SPDX-License-Identifier: MPL-2.0

import { toSec } from "@foxglove/rostime";

import {
  applyStreamModifier,
  constantPathValues,
  isConstantPath,
  MessagePath,
  newStreamState,
  StreamState,
} from "@digitalis/message-path";
import { TopicArgIndex } from "@digitalis/suite-base/components/MessagePathSyntax/TopicArgIndex";
import { simpleGetMessagePathDataItems } from "@digitalis/suite-base/components/MessagePathSyntax/simpleGetMessagePathDataItems";
import { MessageEvent } from "@digitalis/suite-base/players/types";

import { toPlottable } from "./format";

export const HISTORY_SIZE = 120;

/** A row ready for evaluation: parsed path with global variables filled in. */
export type CompiledRow = {
  id: string;
  path: MessagePath;
  /** Changes whenever the evaluated path changes, so the row's state is reset */
  key: string;
};

export type RowState = {
  value: unknown;
  error?: string;
  /** Receive time (seconds) of the message that last updated the value */
  time?: number;
  /** Ring buffer of recent plottable values */
  history: Float64Array;
  historyStart: number;
  historyCount: number;
  /** Previous samples, for `.@derivative` etc. */
  stream: StreamState;
};

function createState(): RowState {
  return {
    value: undefined,
    history: new Float64Array(HISTORY_SIZE),
    historyStart: 0,
    historyCount: 0,
    stream: newStreamState(),
  };
}

/** Values of the ring buffer, oldest first. */
export function historyValues(state: RowState): number[] {
  const out = new Array<number>(state.historyCount);
  for (let i = 0; i < state.historyCount; i++) {
    out[i] = state.history[(state.historyStart + i) % HISTORY_SIZE]!;
  }
  return out;
}

function pushHistory(state: RowState, y: number): void {
  if (state.historyCount < HISTORY_SIZE) {
    state.history[(state.historyStart + state.historyCount) % HISTORY_SIZE] = y;
    state.historyCount++;
  } else {
    state.history[state.historyStart] = y;
    state.historyStart = (state.historyStart + 1) % HISTORY_SIZE;
  }
}

/** The state of a row before any message: without a value, unless its path reads no topic */
function createRowState({ path }: CompiledRow): RowState {
  const state = createState();
  if (isConstantPath(path)) {
    const values = constantPathValues(path);
    state.value = values.length > 1 ? values : values[0];
  }
  return state;
}

/**
 * Current playback time in seconds. While playing it advances with the wall clock between player
 * updates, so values keep aging when a live stream stalls.
 */
export type Playback = {
  /** Player time in seconds */
  current: number | undefined;
  isPlaying: boolean;
  speed: number;
};

export function createPlaybackClock(): (playback: Playback, wallSec: number) => number | undefined {
  let last: number | undefined;
  let wallAtLast = 0;
  return ({ current, isPlaying, speed }, wallSec) => {
    if (current !== last) {
      last = current;
      wallAtLast = wallSec;
    }
    if (current == undefined) {
      return undefined;
    }
    return isPlaying ? current + (wallSec - wallAtLast) * speed : current;
  };
}

/**
 * Latest value per watch row. Fed with every message of the subscribed topics; the UI reads the
 * rows marked dirty once per animation frame, so messages never trigger React renders.
 */
export class WatchStore {
  #rowsByTopic = new Map<string, CompiledRow[]>();
  #states = new Map<string, RowState>();
  #keys = new Map<string, string>();
  #lastByTopic = new Map<string, MessageEvent>();
  #dirty = new Set<string>();
  /** Values of other topics' fields rows read as modifier arguments */
  #topicArgs = new TopicArgIndex();
  /** Current playback or live time in seconds, to compute value ages */
  public now: number | undefined;

  public setRows(rows: readonly CompiledRow[]): void {
    const ids = new Set(rows.map((row) => row.id));
    for (const id of this.#states.keys()) {
      if (!ids.has(id)) {
        this.#states.delete(id);
        this.#keys.delete(id);
      }
    }
    this.#rowsByTopic.clear();
    this.#topicArgs.setPaths(rows.map((row) => row.path));
    for (const row of rows) {
      const topicRows = this.#rowsByTopic.get(row.path.topicName) ?? [];
      topicRows.push(row);
      this.#rowsByTopic.set(row.path.topicName, topicRows);
      if (this.#keys.get(row.id) === row.key) {
        continue;
      }
      // New or changed path: evaluate against the latest message so paused playback shows it too
      this.#keys.set(row.id, row.key);
      const state = createRowState(row);
      this.#states.set(row.id, state);
      const last = this.#lastByTopic.get(row.path.topicName);
      if (last) {
        this.#evaluate(row, state, last);
      }
      this.#dirty.add(row.id);
    }
    // A topic no row reads any more: its last message (maybe a large image or cloud) goes
    for (const topic of this.#lastByTopic.keys()) {
      if (!this.#rowsByTopic.has(topic)) {
        this.#lastByTopic.delete(topic);
      }
    }
  }

  public addMessages(events: readonly MessageEvent[]): void {
    this.#topicArgs.addFrame(events);
    for (const event of events) {
      const rows = this.#rowsByTopic.get(event.topic);
      if (!rows) {
        continue;
      }
      this.#lastByTopic.set(event.topic, event);
      for (const row of rows) {
        const state = this.#states.get(row.id);
        if (state) {
          this.#evaluate(row, state, event);
          this.#dirty.add(row.id);
        }
      }
    }
  }

  /** Forget all values, e.g. after a seek. */
  public reset(): void {
    this.#lastByTopic.clear();
    this.#topicArgs = TopicArgIndex.forPaths(
      [...this.#rowsByTopic.values()].flat().map((row) => row.path),
    );
    for (const row of [...this.#rowsByTopic.values()].flat()) {
      this.#states.set(row.id, createRowState(row));
      this.#dirty.add(row.id);
    }
  }

  public get(id: string): RowState | undefined {
    return this.#states.get(id);
  }

  /** Ids of rows changed since the last call. */
  public takeDirty(): string[] {
    const ids = [...this.#dirty];
    this.#dirty.clear();
    return ids;
  }

  #evaluate(row: CompiledRow, state: RowState, event: MessageEvent): void {
    try {
      const items = simpleGetMessagePathDataItems(event, row.path, this.#topicArgs);
      if (items.length === 0) {
        return; // e.g. a filter that does not match this message: keep the previous value
      }
      let value = items.length === 1 ? items[0] : items;
      if (row.path.modifier != undefined) {
        if (typeof value !== "number" && typeof value !== "bigint") {
          throw new Error(`.${row.path.modifier}() needs a number, got ${typeof value}`);
        }
        const out = [Number.NaN];
        const time = toSec(event.receiveTime);
        applyStreamModifier(state.stream, row.path, [time], [Number(value)], 0, 1, out);
        value = Number.isNaN(out[0]) ? undefined : out[0];
      }
      state.value = value;
      state.error = undefined;
      state.time = toSec(event.receiveTime);
      const y = toPlottable(value);
      if (y != undefined) {
        pushHistory(state, y);
      }
    } catch (err: unknown) {
      state.value = undefined;
      state.error = err instanceof Error ? err.message : String(err);
    }
  }
}
