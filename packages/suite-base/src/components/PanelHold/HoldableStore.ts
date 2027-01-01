// SPDX-License-Identifier: MPL-2.0

import { subtract, Time } from "@foxglove/rostime";
import * as _ from "lodash-es";
import { StoreApi } from "zustand";

import { Immutable, MessageEvent } from "@digitalis/suite";
import type { MessagePipelineInternalState } from "@digitalis/suite-base/components/MessagePipeline/store";
import { MessagePipelineContext } from "@digitalis/suite-base/components/MessagePipeline/types";
import { isPreviewFrame } from "@digitalis/suite-base/components/PlaybackControls/scrubPreview";
import { isRecordingSource } from "@digitalis/suite-base/players/constants";
import { subscriptionCovers } from "@digitalis/suite-base/players/subscriptionEquality";
import { SubscribePayload } from "@digitalis/suite-base/players/types";

import { MissedMessages } from "./MissedMessages";
import { ResumeWait } from "./ResumeWait";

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
/** Between two frames of a held panel, so that it renders each: a frame replaces the last one */
const HELD_FRAME_MS = 50;

/** How far back to look for the keyframe of a video */
const KEYFRAME_SEARCH: Time = { sec: 10, nsec: 0 };

/** A video's frame shows nothing without the ones since its keyframe: all of them up to `message` */
async function withVideoStart(
  context: MessagePipelineContext,
  message: Immutable<MessageEvent>,
  time: Immutable<Time>,
): Promise<Immutable<MessageEvent>[]> {
  if (isPreviewFrame(message)) {
    return [message];
  }
  const start = subtract(time, KEYFRAME_SEARCH);
  let frames: Immutable<MessageEvent>[] = [];
  for await (const result of context.getBatchIterator(message.topic, { start, end: time }) ?? []) {
    if (result.type === "message-event") {
      frames = isPreviewFrame(result.msgEvent) ? [result.msgEvent] : [...frames, result.msgEvent];
    }
  }
  return frames;
}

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
  #resumeWait: ResumeWait | undefined;
  /** The last messages of topics chosen while held on a live source: they come only once */
  readonly #sentWhileHeld = new Map<string, Messages>();
  /** The topics that a held panel still has to load, by subscriber */
  readonly #toLoad = new Map<string, Set<string>>();
  #isLoading = false;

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

  /** Stand still at the current moment. */
  public hold(): void {
    if (this.#mode !== "follow") {
      return;
    }
    this.#mode = "held";
    this.#frozen = this.#freeze(this.getState());
    if (this.#canReadAgain()) {
      this.#sendSubscriptions();
    } else {
      this.#missed = new MissedMessages(this.#base.getState().public.playerState);
    }
    this.#updateBaseSubscription();
    this.#notify();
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
    this.#mode = "resuming";
    const before = this.#base.getState().public;
    const topics = this.#sendSubscriptions();
    const waitingVideos = this.#getWaitingVideos();
    this.#resumeWait = new ResumeWait({
      before,
      topics,
      generation: this.#base.getState().subscriptionGeneration,
      waitingVideos,
    });
    // Messages that another panel already has arrived with the subscriptions
    if (this.#resumeWait.add(this.#base.getState().public, this.#wanted.keys())) {
      this.#follow();
      return;
    }
    this.#resumeTimer = setTimeout(
      () => {
        this.#follow();
      },
      waitingVideos.length > 0 ? KEYFRAME_TIMEOUT_MS : RESUME_TIMEOUT_MS,
    );
    this.#updateBaseSubscription();
  }

  /** When the panel is gone */
  public dispose(): void {
    this.#stopHolding();
  }

  readonly #setSubscriptions: MessagePipelineContext["setSubscriptions"] = (id, payloads) => {
    const before = this.#wanted.get(id) ?? [];
    if (payloads.length > 0) {
      this.#wanted.set(id, payloads);
    } else {
      this.#wanted.delete(id);
    }
    if (this.#mode !== "held" || this.#missed) {
      this.#resumeWait?.keepTopics(this.#getTopics());
      this.#sent.set(id, payloads);
      const sentBefore = this.#base.getState().public.messageEventsBySubscriberId.get(id);
      this.#base.getState().public.setSubscriptions(id, payloads);
      const sent = this.#base.getState().public.messageEventsBySubscriberId.get(id);
      if (this.#missed && sent && sent !== sentBefore) {
        // The next frame replaces them, which may come before the panel goes on
        this.#sentWhileHeld.set(id, [...(this.#sentWhileHeld.get(id) ?? []), ...sent]);
      }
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
        const topics = this.#toLoad.get(id) ?? new Set();
        this.#toLoad.set(id, topics);
        for (const { topic } of added) {
          topics.add(topic);
        }
        void this.#loadHeldMoment();
      }
    }
  };

  /** A held panel shows another topic, or more fields: get them as they were at the held moment */
  async #loadHeldMoment(): Promise<void> {
    if (this.#isLoading) {
      return; // the running one takes them next
    }
    this.#isLoading = true;
    while (this.#toLoad.size > 0) {
      const toLoad = [...this.#toLoad];
      this.#toLoad.clear();
      if (await this.#loadTopics(toLoad)) {
        await new Promise((resolve) => setTimeout(resolve, HELD_FRAME_MS));
      }
    }
    this.#isLoading = false;
  }

  /** Returns whether the panel got a frame */
  async #loadTopics(toLoad: [id: string, topics: Set<string>][]): Promise<boolean> {
    const held = this.#frozen;
    const time = held?.public.playerState.activeData?.currentTime;
    if (!held || !time) {
      return false;
    }
    const topics = _.uniq(toLoad.flatMap(([, ofSubscriber]) => [...ofSubscriber]));
    const loaded = await Promise.all(
      topics.map(async (topic) => {
        try {
          const message = await held.public.getMessageAtTime(topic, time);
          return message ? await withVideoStart(held.public, message, time) : [];
        } catch {
          // The player reports what it can't read
          return [];
        }
      }),
    );
    const messages = loaded.flat();
    const current = this.#frozen;
    const activeData = current?.public.playerState.activeData;
    if (messages.length === 0 || !current || !activeData || activeData.currentTime !== time) {
      return false;
    }
    this.#frozen = {
      ...current,
      public: {
        ...current.public,
        messageEventsBySubscriberId: new Map(
          toLoad.map(([id, ofSubscriber]) => [
            id,
            messages.filter(({ topic }) => ofSubscriber.has(topic)),
          ]),
        ),
        playerState: {
          ...current.public.playerState,
          activeData: { ...activeData, messages },
        },
      },
    };
    this.#notify();
    return true;
  }

  /**
   * Not so for a live source, nor for a server that controls the playback itself: it sends each
   * message once. Only players that load topics when asked for them tell the generation.
   */
  #canReadAgain(): boolean {
    const { capabilities, activeData } = this.#base.getState().public.playerState;
    return isRecordingSource(capabilities) && activeData?.subscriptionGeneration != undefined;
  }

  #getTopics(): Set<string> {
    return new Set([...this.#wanted.values()].flat().map(({ topic }) => topic));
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
   * would otherwise be dropped and load again. Returns the topics it was told anew.
   */
  #sendSubscriptions(): string[] {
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
      return [];
    }
    this.#keepOthersQuiet();
    return all.flatMap(({ id, payloads }) => {
      const before = new Set(this.#sent.get(id)?.map(({ topic }) => topic));
      this.#sent.set(id, payloads);
      this.#base.getState().public.setSubscriptions(id, payloads);
      return payloads.flatMap(({ topic }) => (before.has(topic) ? [] : [topic]));
    });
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

  /** The videos that go on with their next keyframe, as another panel already has the last frame */
  #getWaitingVideos(): string[] {
    // While recordings are compared, a subscriber's id has the side at its end
    const ids = [...this.#wanted.keys()];
    return [...this.#base.getState().waitingForKeyframe].flatMap(([topic, waiting]) =>
      [...waiting].some((waitingId) => ids.some((id) => waitingId.startsWith(id))) ? [topic] : [],
    );
  }

  #stopHolding(): void {
    clearTimeout(this.#resumeTimer);
    this.#resumeTimer = undefined;
    this.#resumeWait = undefined;
    this.#missed = undefined;
    this.#sentWhileHeld.clear();
    this.#toLoad.clear();
    this.#mode = "follow";
    this.#frozen = undefined;
    this.#lastBase = undefined;
    this.#lastPublic = undefined;
    this.#updateBaseSubscription();
  }

  #follow(): void {
    const base = this.#base.getState().public;
    const { activeData } = base.playerState;
    const byId = base.messageEventsBySubscriberId;
    const heldSeek = this.#frozen?.public.playerState.activeData?.lastSeekTime;
    const own = new Map<string, Messages>();
    if (this.#missed) {
      const missed = this.#missed.take();
      const known = new Set(missed);
      for (const [id, payloads] of this.#wanted) {
        const topics = new Set(payloads.map(({ topic }) => topic));
        // The last message of a topic chosen while held came to its subscriber only
        const sent = (this.#sentWhileHeld.get(id) ?? []).filter((msg) => !known.has(msg));
        const messages = [...sent, ...missed].filter(({ topic }) => topics.has(topic));
        if (messages.length > 0) {
          own.set(id, messages);
        }
      }
      if (own.size > 0) {
        const messages = [...new Set([...[...own.values()].flat(), ...missed])];
        this.#catchUp = { source: activeData?.messages, sourceById: byId, messages, byId: own };
      }
    } else {
      const videoFrames = this.#resumeWait?.videoFrames() ?? [];
      for (const [id, payloads] of this.#wanted) {
        const wanted = new Set(payloads.map(({ topic }) => topic));
        const videos = videoFrames.filter(({ topic }) => wanted.has(topic));
        const sent = (byId.get(id) ?? []).filter((msg) => !videos.includes(msg));
        const topics = new Set([...videos, ...sent].map(({ topic }) => topic));
        // Topics read all along, e.g. preloaded ones, don't load again: their last messages
        const known = base.getLastMessages(id).filter(({ topic }) => !topics.has(topic));
        own.set(id, [...known, ...videos, ...sent]);
      }
      this.#catchUp = {
        source: activeData?.messages,
        sourceById: byId,
        messages: [...new Set([...[...own.values()].flat(), ...(activeData?.messages ?? [])])],
        byId: own,
      };
      const seek = activeData?.lastSeekTime;
      if (seek != undefined && this.#shiftedSeek(seek) === heldSeek) {
        // Players count seeks or take the time in ms: a fraction is never the next one
        this.#seekShiftCount = (this.#seekShiftCount + 1) % 1000;
        this.#seekShift = { at: seek, by: (this.#seekShiftCount + 1) / 1024 };
      }
    }
    this.#stopHolding();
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
      if (this.#resumeWait?.add(this.#base.getState().public, this.#wanted.keys()) === true) {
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
