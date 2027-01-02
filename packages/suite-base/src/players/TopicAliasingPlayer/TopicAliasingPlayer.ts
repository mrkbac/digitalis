// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { Time } from "@foxglove/rostime";
import * as _ from "lodash-es";

import { MutexLocked } from "@digitalis/den/async";
import Logger from "@digitalis/log";
import type { IWritable } from "@digitalis/mcap-core";
import { Immutable, Metadata, MessageEvent, ParameterValue } from "@digitalis/suite";
import { GlobalVariables } from "@digitalis/suite-base/hooks/useGlobalVariables";
import type {
  KeepLiveClipArgs,
  LiveClipResult,
} from "@digitalis/suite-base/players/liveHistory/AlertClips";
import {
  BatchIteratorOptions,
  AdvertiseOptions,
  Player,
  PlayerState,
  PublishPayload,
  SetSubscriptionsOptions,
  SubscribePayload,
  InspectionIteratorOptions,
} from "@digitalis/suite-base/players/types";

import { GetBackfillMessagesArgs, IteratorResult } from "../IterablePlayer/IIterableSource";
import type { CoverageSpan, TopicCoverageArgs } from "../IterablePlayer/shared/topicCoverage";
import type { AliasingStateProcessor } from "./AliasingStateProcessor";
import {
  StateFactoryInput,
  StateProcessorFactory,
  TopicAliasFunctions,
} from "./StateProcessorFactory";

export type { TopicAliasFunctions };

const log = Logger.getLogger(__filename);

type TopicAliasEntry = TopicAliasFunctions[number];

/** How long a state with new topics waits for the aliases of variables that keep changing */
const REMOTE_ALIASES_DEADLINE_MS = 2000;

/**
 * This is a player that wraps an underlying player and applies aliases to all topic names
 * in data emitted from the player.
 *
 * Aliases that alias input topics to other input topics or that request conflicting
 * aliases from multiple input topics to the same output topic are disallowed and flagged
 * as player alerts
 */
export class TopicAliasingPlayer implements Player {
  readonly #player: Player;

  #inputs: Immutable<StateFactoryInput>;
  #aliasedSubscriptions: undefined | SubscribePayload[];
  #subscriptions: SubscribePayload[] = [];
  #subscriptionGeneration: number | undefined;

  // True if no aliases are active and we can pass calls directly through to the
  // underlying player.
  #skipAliasing: boolean;

  #stateProcessorFactory: StateProcessorFactory = new StateProcessorFactory();
  // Undefined when nothing is aliased: state and subscriptions pass through unchanged
  #stateProcessor: AliasingStateProcessor | undefined;

  // What the alias functions that run outside the app's page returned for the current inputs
  #remoteAliases = new Map<
    Immutable<TopicAliasEntry>,
    ReturnType<TopicAliasEntry["aliasFunction"]>
  >();
  #remoteRequest = 0;
  #completedRemoteRequest = 0;
  #remoteResolution: Promise<void> | undefined;
  #isClosed = false;

  #shownAliases = new Map<string, readonly string[]>();

  #lastPlayerState?: PlayerState;
  #reemitQueued = false;

  // We only want to be emitting one state at a time however we also queue emits from global
  // variable updates which can happen at a different time to new state from the wrapped player. The
  // mutex prevents invoking the listener concurrently.
  #listener?: MutexLocked<(state: PlayerState) => Promise<void>>;

  /** Absent when the wrapped player has none, so callers fall back to their own lookup. */
  public readonly fetchAsset?: Player["fetchAsset"];

  public constructor(player: Player) {
    this.#player = player;
    this.fetchAsset = player.fetchAsset?.bind(player);
    this.#skipAliasing = true;
    this.#inputs = {
      aliasFunctions: [],
      topics: undefined,
      variables: {},
    };
  }

  public getMetadata(): ReadonlyArray<Readonly<Metadata>> {
    return this.#player.getMetadata?.() ?? Object.freeze([]);
  }

  public getInspectionIterator(
    topics: readonly string[],
    options?: InspectionIteratorOptions,
  ): AsyncIterableIterator<Readonly<IteratorResult>> | undefined {
    return this.#player.getInspectionIterator?.(topics, options);
  }

  public async getTopicCoverage(args: TopicCoverageArgs): Promise<CoverageSpan[] | undefined> {
    return await this.#player.getTopicCoverage?.(args);
  }

  public getBatchIterator(
    topic: string,
    options?: BatchIteratorOptions,
  ): AsyncIterableIterator<Readonly<IteratorResult>> | undefined {
    return this.#player.getBatchIterator(topic, options);
  }

  // No alias translation, matching getBatchIterator above — these unstable/advanced APIs
  // operate on raw underlying topic names.
  public async getBackfillMessages(args: GetBackfillMessagesArgs): Promise<MessageEvent[]> {
    return (await this.#player.getBackfillMessages?.(args)) ?? [];
  }

  public getLiveState(topics: ReadonlySet<string>): MessageEvent[] {
    return this.#player.getLiveState?.(topics) ?? [];
  }

  public setListener(listener: (playerState: PlayerState) => Promise<void>): void {
    this.#listener = new MutexLocked(listener);

    this.#player.setListener(async (state) => {
      await this.#onPlayerState(state);
    });
  }

  public setAliasFunctions(aliasFunctions: Immutable<TopicAliasFunctions>): void {
    this.#inputs = { ...this.#inputs, aliasFunctions };
    this.#skipAliasing = aliasFunctions.length === 0;
    this.#onInputsChanged();
  }

  public close(): void {
    this.#isClosed = true;
    this.#player.close();
  }

  public setSubscriptions(
    subscriptions: SubscribePayload[],
    generation?: number,
    options?: SetSubscriptionsOptions,
  ): void {
    this.#subscriptions = subscriptions;
    this.#subscriptionGeneration = generation;
    this.#aliasedSubscriptions =
      this.#stateProcessor?.aliasSubscriptions(subscriptions) ?? subscriptions;
    const sources = this.#updateShownAliases();
    this.#player.setSubscriptions(
      this.#aliasedSubscriptions,
      generation,
      options?.load === "missing"
        ? {
            load: "missing",
            resend: [
              ...new Set([
                ...(options.resend ?? []).flatMap(
                  (topic) => this.#shownAliases.get(topic) ?? topic,
                ),
                ...sources,
              ]),
            ],
          }
        : options,
    );
  }

  /**
   * Remember the source topics of the subscribed aliases. Returns those of aliases that are new or
   * have other sources: the player may have sent a source's current message, but not as this alias.
   */
  #updateShownAliases(): string[] {
    const previous = this.#shownAliases;
    this.#shownAliases = new Map(
      this.#subscriptions.flatMap(({ topic }) => {
        const sources =
          this.#stateProcessor?.aliasSubscriptions([{ topic }]).map((sub) => sub.topic) ?? [];
        return sources.some((source) => source !== topic) ? [[topic, sources] as const] : [];
      }),
    );
    return [...this.#shownAliases].flatMap(([topic, sources]) =>
      _.isEqual(sources, previous.get(topic)) ? [] : sources,
    );
  }

  public setPublishers(publishers: AdvertiseOptions[]): void {
    this.#player.setPublishers?.(publishers);
  }

  public setParameter(key: string, value: ParameterValue): void {
    this.#player.setParameter(key, value);
  }

  public publish(request: PublishPayload): void {
    this.#player.publish(request);
  }

  public async callService(service: string, request: unknown): Promise<unknown> {
    return await this.#player.callService(service, request);
  }

  public startPlayback?(): void {
    this.#player.startPlayback?.();
  }

  public pausePlayback?(): void {
    this.#player.pausePlayback?.();
  }

  public seekPlayback?(time: Time): void {
    this.#player.seekPlayback?.(time);
  }

  public setCompareOffsets(offsetsSec: readonly number[], request: number): void {
    this.#player.setCompareOffsets?.(offsetsSec, request);
  }

  public async keepLiveClip(args: KeepLiveClipArgs): Promise<LiveClipResult> {
    return (
      (await this.#player.keepLiveClip?.(args)) ?? {
        type: "failed",
        error: new Error("This connection keeps no history"),
      }
    );
  }

  public async exportLiveHistory(writable: IWritable): Promise<void> {
    await this.#player.exportLiveHistory?.(writable);
  }

  public playUntil?(time: Time): void {
    if (this.#player.playUntil) {
      this.#player.playUntil(time);
      return;
    }
    this.#player.seekPlayback?.(time);
  }

  public setPlaybackSpeed?(speedFraction: number): void {
    this.#player.setPlaybackSpeed?.(speedFraction);
  }

  public setGlobalVariables(globalVariables: GlobalVariables): void {
    this.#player.setGlobalVariables?.(globalVariables);

    this.#inputs = { ...this.#inputs, variables: globalVariables };
    this.#onInputsChanged();
  }

  async #onPlayerState(playerState: PlayerState) {
    // States from the wrapped player are never dropped: the mutex queues them behind an emit
    // already in progress.
    await this.#listener?.runExclusive(async (listener) => {
      // Remember the last player state so we can re-process it when the alias inputs change
      this.#lastPlayerState = playerState;

      // Player topics are an input to the alias functions, so new topics re-build the aliases
      if (playerState.activeData?.topics !== this.#inputs.topics) {
        this.#inputs = { ...this.#inputs, topics: playerState.activeData?.topics };
        if (this.#hasRemoteAliases()) {
          let resolution = this.#startRemoteResolution();
          await resolution;
          // Variables that changed in the meantime started another one, with these topics. While they
          // keep changing, show the latest answer; the one still to come updates it.
          const deadline = performance.now() + REMOTE_ALIASES_DEADLINE_MS;
          while (resolution !== this.#remoteResolution && performance.now() < deadline) {
            resolution = this.#remoteResolution!;
            await resolution;
          }
          if (this.#isClosed) {
            return;
          }
        }
        this.#updateStateProcessor();
      }

      await listener(this.#process(playerState));
    });
  }

  #onInputsChanged(): void {
    if (this.#hasRemoteAliases() && this.#inputs.topics != undefined) {
      void this.#startRemoteResolution().then(() => {
        if (!this.#isClosed) {
          this.#reprocessLastState();
        }
      });
    } else {
      this.#reprocessLastState();
    }
  }

  #hasRemoteAliases(): boolean {
    return this.#inputs.aliasFunctions.some((entry) => entry.resolveRemotely != undefined);
  }

  // eslint-disable-next-line @typescript-eslint/promise-function-async -- compared by identity
  #startRemoteResolution(): Promise<void> {
    const resolution = this.#resolveRemoteAliases();
    this.#remoteResolution = resolution;
    return resolution;
  }

  /** Ask the alias functions that run outside the app's page for the current inputs. */
  async #resolveRemoteAliases(): Promise<void> {
    const request = ++this.#remoteRequest;
    const { aliasFunctions, topics = [], variables } = this.#inputs;
    const args = { topics, globalVariables: variables };
    const noAliases: ReturnType<TopicAliasEntry["aliasFunction"]> = [];
    const resolved = await Promise.all(
      aliasFunctions.map(async (entry) => {
        try {
          return [entry, (await entry.resolveRemotely?.(args)) ?? noAliases] as const;
        } catch (err: unknown) {
          log.error(`Topic aliases of extension ${entry.extensionId} failed`, err);
          return [entry, noAliases] as const;
        }
      }),
    );
    // The answer of a later request has newer inputs
    if (request > this.#completedRemoteRequest) {
      this.#completedRemoteRequest = request;
      this.#remoteAliases = new Map(resolved);
    }
  }

  /** The inputs with the answers of alias functions that run outside the app's page filled in */
  #synchronousInputs(): Immutable<StateFactoryInput> {
    if (!this.#hasRemoteAliases()) {
      return this.#inputs;
    }
    return {
      ...this.#inputs,
      aliasFunctions: this.#inputs.aliasFunctions.map((entry) =>
        entry.resolveRemotely
          ? { ...entry, aliasFunction: () => this.#remoteAliases.get(entry) ?? [] }
          : entry,
      ),
    };
  }

  #process(playerState: PlayerState): PlayerState {
    return this.#stateProcessor?.process(playerState, this.#subscriptions) ?? playerState;
  }

  /**
   * Build the state processor for the current inputs. When it changes, re-alias the subscriptions.
   * @returns whether the processor changed
   */
  #updateStateProcessor(): boolean {
    // Alias functions need the player's topics, so nothing is aliased before the first state
    const stateProcessor =
      this.#skipAliasing || this.#inputs.topics == undefined
        ? undefined
        : this.#stateProcessorFactory.buildStateProcessor(this.#synchronousInputs());
    if (stateProcessor === this.#stateProcessor) {
      return false;
    }
    this.#stateProcessor = stateProcessor;
    this.#resetSubscriptions();
    return true;
  }

  /**
   * Apply changed alias functions or global variables to the last player state, so panels see the
   * new aliased topics and messages.
   *
   * Skipped while playing: the player's next state picks up the new aliases, and an extra emit
   * would interfere with playback. It assumes a playing player emits state quickly.
   */
  #reprocessLastState(): void {
    if (!this.#updateStateProcessor() || this.#lastPlayerState?.activeData?.isPlaying !== false) {
      return;
    }
    // Coalesce: one queued re-emit of the latest state covers any number of input changes
    if (this.#reemitQueued || !this.#listener) {
      return;
    }
    this.#reemitQueued = true;
    void this.#listener.runExclusive(async (listener) => {
      this.#reemitQueued = false;
      if (this.#lastPlayerState) {
        await listener(this.#process(this.#lastPlayerState));
      }
    });
  }

  /**
   * Re-calculate the subscriptions using the latest state processor. If the subscriptions have
   * changed then call setSubscriptions on the wrapped player.
   */
  #resetSubscriptions() {
    const aliasedSubscriptions =
      this.#stateProcessor?.aliasSubscriptions(this.#subscriptions) ?? this.#subscriptions;
    this.#updateShownAliases();
    if (!_.isEqual(this.#aliasedSubscriptions, aliasedSubscriptions)) {
      this.#aliasedSubscriptions = aliasedSubscriptions;
      this.#player.setSubscriptions(aliasedSubscriptions, this.#subscriptionGeneration);
    }
  }
}
