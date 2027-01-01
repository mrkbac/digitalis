// SPDX-License-Identifier: MPL-2.0

import * as _ from "lodash-es";
import { StoreApi } from "zustand";

import { Immutable, MessageEvent } from "@digitalis/suite";
import type { MessagePipelineInternalState } from "@digitalis/suite-base/components/MessagePipeline/store";
import { MessagePipelineContext } from "@digitalis/suite-base/components/MessagePipeline/types";
import {
  isPreviewFrame,
  VIDEO_SCHEMAS,
} from "@digitalis/suite-base/components/PlaybackControls/scrubPreview";
import { isRecordingSource } from "@digitalis/suite-base/players/constants";
import { subscriptionCovers } from "@digitalis/suite-base/players/subscriptionEquality";
import { SubscribePayload } from "@digitalis/suite-base/players/types";

import { MissedMessages } from "./MissedMessages";

type State = MessagePipelineInternalState;
type Payloads = Immutable<SubscribePayload[]>;
type Messages = readonly Immutable<MessageEvent>[];
type MessagesById = ReadonlyMap<string, Messages>;

/** How long a panel that goes on waits for its topics, which may have no message yet */
const RESUME_TIMEOUT_MS = 1000;
/** The same for a video that another panel plays: it starts with the next keyframe */
const KEYFRAME_TIMEOUT_MS = 10_000;
/** Longer than it takes until the player has the changed subscriptions */
const QUIET_MS = 100;

/**
 * A panel's view of the message pipeline that can stand still while the pipeline goes on: the same
 * store API, so every hook that reads the pipeline, and so every panel, works unchanged.
 *
 * - A recording's topics are not read for a held panel. When it goes on, they are loaded as for a
 *   panel that was just added, and the panel starts over as after a seek.
 * - What a live source sends can't be read again, so the subscriptions stay. The panel gets what it
 *   missed in one frame.
 */
export class HoldableStore implements StoreApi<State> {
  readonly #base: StoreApi<State>;
  readonly #onResumed: () => void;
  readonly #onNeedsData: () => void;
  readonly #listeners = new Set<(state: State, previous: State) => void>();
  #unsubscribeBase: (() => void) | undefined;
  #lastNotified: State | undefined;

  #mode: "follow" | "held" | "resuming" = "follow";
  /** What the panel sees while it doesn't follow */
  #frozen: State | undefined;
  /** What the panel's subscribers ask for, and what of it the pipeline was told */
  readonly #wanted = new Map<string, Payloads>();
  readonly #sent = new Map<string, Payloads>();
  #missed: MissedMessages | undefined;
  #resumeTimer: ReturnType<typeof setTimeout> | undefined;
  #resumeFrom:
    | {
        seek: number | undefined;
        byId: MessagesById;
        videoCount: number;
        startedVideos: Set<string>;
      }
    | undefined;

  /** The messages to show instead of the pipeline's own, for as long as its frame is `source` */
  #catchUp:
    | {
        source: Messages | undefined;
        sourceById: MessagesById;
        messages: Messages;
        byId: MessagesById;
      }
    | undefined;
  /** Makes the seek time `at` look like another one, so that panels start over */
  #seekShift: { at: number; by: number } | undefined;
  #seekShiftCount = 0;

  #lastBase: State | undefined;
  #lastMapped: State | undefined;
  #lastPublic: { from: MessagePipelineContext; to: MessagePipelineContext } | undefined;

  public readonly setState: StoreApi<State>["setState"];

  /**
   * `onResumed`: the panel follows again after `resume`. `onNeedsData`: a held panel asks for data
   * that there is no way to get for the held moment.
   */
  public constructor(
    base: StoreApi<State>,
    { onResumed, onNeedsData }: { onResumed: () => void; onNeedsData: () => void },
  ) {
    this.#base = base;
    this.setState = base.setState;
    this.#onResumed = onResumed;
    this.#onNeedsData = onNeedsData;
  }

  public readonly getState = (): State => this.#frozen ?? this.#mapState(this.#base.getState());

  public readonly getInitialState = this.getState;

  public readonly subscribe: StoreApi<State>["subscribe"] = (listener) => {
    this.#listeners.add(listener);
    this.#updateBaseSubscription();
    return () => {
      this.#listeners.delete(listener);
      this.#updateBaseSubscription();
    };
  };

  /** Stand still at the current moment, or at the one still shown if the panel waits to go on. */
  public hold(): void {
    if (this.#mode === "held") {
      return;
    }
    const wasFollowing = this.#mode === "follow";
    this.#stopWaiting();
    this.#mode = "held";
    if (wasFollowing) {
      this.#frozen = this.#freeze(this.getState());
    }
    if (this.#isRecording()) {
      this.#sendSubscriptions();
    } else {
      this.#missed = new MissedMessages(this.#base.getState().public.playerState);
    }
    this.#updateBaseSubscription();
    if (wasFollowing) {
      this.#notify();
    }
  }

  /** Follow the pipeline again. A recording's messages load first; until then nothing changes. */
  public resume(): void {
    if (this.#mode !== "held") {
      return;
    }
    if (this.#missed) {
      this.#follow();
      return;
    }
    const { playerState, messageEventsBySubscriberId } = this.#base.getState().public;
    this.#mode = "resuming";
    this.#resumeFrom = {
      seek: playerState.activeData?.lastSeekTime,
      byId: messageEventsBySubscriberId,
      videoCount: 0,
      startedVideos: new Set(),
    };
    const isLoading = this.#sendSubscriptions();
    this.#resumeFrom.videoCount = this.#countWaitingVideos();
    // Messages that another panel already has arrived within that call
    if (!isLoading || this.#hasResumeData()) {
      this.#follow();
      return;
    }
    this.#resumeTimer = setTimeout(
      () => {
        this.#follow();
      },
      this.#resumeFrom.videoCount > 0 ? KEYFRAME_TIMEOUT_MS : RESUME_TIMEOUT_MS,
    );
    this.#updateBaseSubscription();
  }

  /** When the panel is gone */
  public dispose(): void {
    this.#stopWaiting();
    this.#missed = undefined;
  }

  readonly #setSubscriptions: MessagePipelineContext["setSubscriptions"] = (id, payloads) => {
    const before = this.#wanted.get(id) ?? [];
    if (payloads.length > 0) {
      this.#wanted.set(id, payloads);
    } else {
      this.#wanted.delete(id);
    }
    if (this.#mode !== "held" || this.#missed) {
      this.#sent.set(id, payloads);
      this.#base.getState().public.setSubscriptions(id, payloads);
    } else {
      this.#sendSubscriptions();
    }
    if (payloads.length === 0) {
      this.#sent.delete(id);
    }
    if (this.#mode !== "held") {
      return;
    }
    const added = payloads.filter((next) => !before.some((old) => subscriptionCovers(old, next)));
    if (added.length > 0) {
      if (this.#missed) {
        this.#onNeedsData();
      } else {
        void this.#loadHeldMoment(id, added);
      }
    }
  };

  /** A held panel shows another topic, or more fields: get them as they were at the held moment */
  async #loadHeldMoment(id: string, payloads: Payloads): Promise<void> {
    const held = this.#frozen;
    const time = held?.public.playerState.activeData?.currentTime;
    if (!held || !time) {
      return;
    }
    const topics = _.uniq(payloads.map(({ topic }) => topic));
    const loaded = await Promise.all(
      topics.map(async (topic) => {
        try {
          return await held.public.getMessageAtTime(topic, time);
        } catch {
          // The player reports what it can't read
          return undefined;
        }
      }),
    );
    const messages = loaded.filter((message) => message != undefined);
    const current = this.#frozen;
    const activeData = current?.public.playerState.activeData;
    if (messages.length === 0 || !current || !activeData || activeData.currentTime !== time) {
      return;
    }
    this.#frozen = {
      ...current,
      public: {
        ...current.public,
        messageEventsBySubscriberId: new Map([[id, messages]]),
        playerState: {
          ...current.public.playerState,
          activeData: { ...activeData, messages },
        },
      },
    };
    this.#notify();
  }

  #isRecording(): boolean {
    return isRecordingSource(this.#base.getState().public.playerState.capabilities);
  }

  /** What a held panel shows: paused, and with the last messages of this moment */
  #freeze(state: State): State {
    const { playerState, getLastMessages } = state.public;
    const lastMessages = new Map([...this.#wanted.keys()].map((id) => [id, getLastMessages(id)]));
    return {
      ...state,
      public: {
        ...state.public,
        getLastMessages: (id) => lastMessages.get(id) ?? [],
        playerState: playerState.activeData
          ? { ...playerState, activeData: { ...playerState.activeData, isPlaying: false } }
          : playerState,
      },
    };
  }

  /**
   * Tell the pipeline what the panel needs now: while held only what is preloaded anyway, which
   * would otherwise be dropped and load again. Returns whether anything changed.
   */
  #sendSubscriptions(): boolean {
    const changes = [...this.#wanted].flatMap(([id, wanted]) => {
      const payloads =
        this.#mode === "held" ? wanted.filter(({ preloadType }) => preloadType === "full") : wanted;
      return _.isEqual(this.#sent.get(id) ?? [], payloads) ? [] : [{ id, payloads }];
    });
    const gone = [...this.#sent].flatMap(([id, payloads]) =>
      payloads.length > 0 && !this.#wanted.has(id) ? [{ id, payloads: [] }] : [],
    );
    const all = [...changes, ...gone];
    if (all.length === 0) {
      return false;
    }
    this.#keepOthersQuiet();
    for (const { id, payloads } of all) {
      this.#sent.set(id, payloads);
      this.#base.getState().public.setSubscriptions(id, payloads);
    }
    return true;
  }

  /** The other panels keep what they show (see useQuietSubscriptions) */
  #keepOthersQuiet(): void {
    const add = (count: number) => {
      this.#base.setState((state) => ({
        quietSubscriberCount: state.quietSubscriberCount + count,
      }));
    };
    add(1);
    setTimeout(add, QUIET_MS, -1);
  }

  /** Whether there is something new to show. A video without its keyframe shows nothing yet. */
  #hasResumeData(): boolean {
    const { playerState, messageEventsBySubscriberId } = this.#base.getState().public;
    const from = this.#resumeFrom;
    if (!from || playerState.activeData?.lastSeekTime !== from.seek) {
      return true;
    }
    let hasNew = false;
    for (const id of this.#wanted.keys()) {
      const messages = messageEventsBySubscriberId.get(id);
      if (messages && messages !== from.byId.get(id)) {
        hasNew = true;
        for (const message of from.videoCount > 0 ? messages : []) {
          if (VIDEO_SCHEMAS.has(message.schemaName) && isPreviewFrame(message)) {
            from.startedVideos.add(message.topic);
          }
        }
      }
    }
    return hasNew && from.startedVideos.size >= from.videoCount;
  }

  /** The videos that go on with their next keyframe, as another panel already has the last frame */
  #countWaitingVideos(): number {
    // While recordings are compared, a subscriber's id has the side at its end
    const ids = [...this.#wanted.keys()];
    return [...this.#base.getState().waitingForKeyframe.values()].filter((waiting) =>
      [...waiting].some((waitingId) => ids.some((id) => waitingId.startsWith(id))),
    ).length;
  }

  #stopWaiting(): void {
    clearTimeout(this.#resumeTimer);
    this.#resumeTimer = undefined;
    this.#resumeFrom = undefined;
  }

  #follow(): void {
    const base = this.#base.getState().public;
    const { activeData } = base.playerState;
    const byId = base.messageEventsBySubscriberId;
    const heldSeek = this.#frozen?.public.playerState.activeData?.lastSeekTime;
    if (this.#missed) {
      const messages = this.#missed.take();
      if (messages.length > 0) {
        this.#catchUp = {
          source: activeData?.messages,
          sourceById: byId,
          messages,
          byId: new Map(
            [...this.#wanted].map(([id, payloads]) => {
              const topics = new Set(payloads.map(({ topic }) => topic));
              return [id, messages.filter(({ topic }) => topics.has(topic))];
            }),
          ),
        };
      }
    } else {
      // Topics read all along, e.g. preloaded ones, don't load again: their last messages
      const own = new Map(
        [...this.#wanted.keys()].map((id) => {
          const sent = byId.get(id) ?? [];
          const topics = new Set(sent.map(({ topic }) => topic));
          const known = base.getLastMessages(id).filter(({ topic }) => !topics.has(topic));
          return [id, known.length > 0 ? [...known, ...sent] : sent];
        }),
      );
      this.#catchUp = {
        source: activeData?.messages,
        sourceById: byId,
        messages: [...new Set([...(activeData?.messages ?? []), ...[...own.values()].flat()])],
        byId: own,
      };
      const seek = activeData?.lastSeekTime;
      if (seek != undefined && this.#shiftedSeek(seek) === heldSeek) {
        // Players count seeks or take the time in ms: a fraction is never the next one
        this.#seekShiftCount = (this.#seekShiftCount + 1) % 1000;
        this.#seekShift = { at: seek, by: (this.#seekShiftCount + 1) / 1024 };
      }
    }
    this.#stopWaiting();
    this.#missed = undefined;
    this.#mode = "follow";
    this.#frozen = undefined;
    this.#lastBase = undefined;
    this.#lastPublic = undefined;
    this.#updateBaseSubscription();
    this.#notify();
    this.#onResumed();
  }

  #updateBaseSubscription(): void {
    // A held panel of a recording costs nothing: it does not even listen
    const isNeeded =
      this.#mode === "held"
        ? this.#missed != undefined
        : this.#mode === "resuming" || this.#listeners.size > 0;
    if (isNeeded && !this.#unsubscribeBase) {
      this.#lastNotified = this.getState();
      this.#unsubscribeBase = this.#base.subscribe(this.#onBaseChange);
    } else if (!isNeeded) {
      this.#unsubscribeBase?.();
      this.#unsubscribeBase = undefined;
    }
  }

  readonly #onBaseChange = (): void => {
    if (this.#mode === "follow") {
      this.#notify();
    } else if (this.#mode === "resuming") {
      if (this.#hasResumeData()) {
        this.#follow();
      }
    } else {
      this.#missed?.add(
        this.#base.getState().public.playerState,
        [...this.#wanted.values()].flat(),
      );
    }
  };

  #notify(): void {
    const next = this.getState();
    const previous = this.#lastNotified ?? next;
    this.#lastNotified = next;
    for (const listener of [...this.#listeners]) {
      listener(next, previous);
    }
  }

  #mapState(state: State): State {
    if (state !== this.#lastBase || !this.#lastMapped) {
      this.#lastBase = state;
      this.#lastMapped = { ...state, public: this.#mapPublic(state.public) };
    }
    return this.#lastMapped;
  }

  #mapPublic(from: MessagePipelineContext): MessagePipelineContext {
    if (this.#lastPublic?.from === from) {
      return this.#lastPublic.to;
    }
    const to = this.#withCatchUp({ ...from, setSubscriptions: this.#setSubscriptions });
    this.#lastPublic = { from, to };
    return to;
  }

  #shiftedSeek(seek: number): number {
    return this.#seekShift?.at === seek ? seek + this.#seekShift.by : seek;
  }

  #withCatchUp(context: MessagePipelineContext): MessagePipelineContext {
    const { activeData } = context.playerState;
    if (this.#catchUp && this.#catchUp.source !== activeData?.messages) {
      this.#catchUp = undefined;
    }
    if (activeData && this.#seekShift && this.#seekShift.at !== activeData.lastSeekTime) {
      this.#seekShift = undefined;
    }
    const catchUp = this.#catchUp;
    if (!activeData || (!catchUp && !this.#seekShift)) {
      return context;
    }
    let byId = context.messageEventsBySubscriberId;
    if (catchUp && catchUp.byId.size > 0) {
      const merged = new Map(byId);
      for (const [id, messages] of catchUp.byId) {
        // A subscriber may have got the last message of a new topic since
        if (byId.get(id) === catchUp.sourceById.get(id)) {
          merged.set(id, messages);
        }
      }
      byId = merged;
    }
    return {
      ...context,
      messageEventsBySubscriberId: byId,
      playerState: {
        ...context.playerState,
        activeData: {
          ...activeData,
          messages: catchUp?.messages ?? activeData.messages,
          lastSeekTime: this.#shiftedSeek(activeData.lastSeekTime),
        },
      },
    };
  }
}
