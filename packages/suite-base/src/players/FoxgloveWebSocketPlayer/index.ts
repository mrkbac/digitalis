// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { MessageDefinition, isMsgDefEqual } from "@foxglove/message-definition";
import { stringify as stringifyMessageDefinition } from "@foxglove/rosmsg";
import CommonRosTypes from "@foxglove/rosmsg-msgs-common";
import { MessageWriter as Ros1MessageWriter } from "@foxglove/rosmsg-serialization";
import { MessageWriter as Ros2MessageWriter } from "@foxglove/rosmsg2-serialization";
import {
  compare,
  fromMillis,
  fromNanoSec,
  isGreaterThan,
  isLessThan,
  Time,
  toNanoSec,
} from "@foxglove/rostime";
import * as _ from "lodash-es";

import { debouncePromise } from "@digitalis/den/async";
import Log from "@digitalis/log";
import { IWritable, McapWriter } from "@digitalis/mcap-core";
import { loadRewriteChunkDeps, parseChannel } from "@digitalis/mcap-support";
import { ParameterValue } from "@digitalis/suite";
import { Asset } from "@digitalis/suite-base/components/PanelExtensionAdapter";
import { APP_CONFIG } from "@digitalis/suite-base/constants/config";
import type { IteratorResult } from "@digitalis/suite-base/players/IterablePlayer/IIterableSource";
import {
  type LiveConnectionBackend,
  reconnectDelayMs,
  STABLE_CONNECTION_MS,
} from "@digitalis/suite-base/players/LiveConnectionBackend";
import {
  LIVE_QUEUE_MAX_BYTES,
  LiveMessageQueue,
} from "@digitalis/suite-base/players/LiveMessageQueue";
import PlayerAlertManager from "@digitalis/suite-base/players/PlayerAlertManager";
import { PLAYER_CAPABILITIES } from "@digitalis/suite-base/players/constants";
import {
  AlertClips,
  type KeepLiveClipArgs,
  type LiveClipResult,
} from "@digitalis/suite-base/players/liveHistory/AlertClips";
import {
  HeapUsage,
  heapLimitBytes,
  LiveHistoryBuffer,
  seedKeys,
  WHOLE_MESSAGE_KEYS,
} from "@digitalis/suite-base/players/liveHistory/LiveHistoryBuffer";
import { LiveRecorder } from "@digitalis/suite-base/players/liveHistory/LiveRecorder";
import { zstdIfSmaller } from "@digitalis/suite-base/players/liveHistory/compressChunk";
import {
  formatLiveHistoryMemory,
  liveHistorySettings,
} from "@digitalis/suite-base/players/liveHistory/liveHistorySettings";
import {
  STORAGE_UNAVAILABLE_ERROR,
  supportsLiveRecording,
} from "@digitalis/suite-base/players/liveHistory/liveRecordings";
import { MessageSizeEstimator } from "@digitalis/suite-base/players/messageMemoryEstimation";
import { PROXY_MISSING_REASON } from "@digitalis/suite-base/players/proxyExtension";
import {
  BatchIteratorOptions,
  AdvertiseOptions,
  MessageEvent,
  Player,
  PlayerPresence,
  PlayerAlert,
  PlayerState,
  PublishPayload,
  ServiceTypeInfo,
  SubscribePayload,
  Topic,
  TopicStats,
} from "@digitalis/suite-base/players/types";
import { PROXY_EXTENSION_URL } from "@digitalis/suite-base/players/wsProxyOrigins";
import { randomUUID } from "@digitalis/suite-base/util/randomUUID";
import { ros2CommonDatatypes } from "@digitalis/suite-base/util/ros2CommonDatatypes";
import rosDatatypesToMessageDefinition from "@digitalis/suite-base/util/rosDatatypesToMessageDefinition";
import { toError } from "@digitalis/suite-base/util/toError";

import { isMixedContentWs } from "./ExtensionProxySocket";
import { JsonMessageWriter } from "./JsonMessageWriter";
import {
  FALLBACK_PUBLICATION_ENCODING,
  GET_ALL_PARAMS_PERIOD_MS,
  GET_ALL_PARAMS_REQUEST_ID,
  ROS_ENCODINGS,
  SUBSCRIPTION_WARNING_SUPPRESSION_MS,
  SUPPORTED_PUBLICATION_ENCODINGS,
  SUPPORTED_SERVICE_ENCODINGS,
  ZERO_TIME,
} from "./constants";
import { dataTypeToFullName, statusLevelToAlertSeverity } from "./helpers";
import { FoxgloveClient } from "./protocol/client";
import {
  ChannelId,
  ClientChannelWithoutId,
  FetchAssetResponse,
  FetchAssetStatus,
  Parameter,
  PlaybackState,
  PlaybackStatus,
  ServerCapability,
  ServiceCallPayload,
  ServiceCallResponse,
  StatusLevel,
  SUBPROTOCOLS,
  SubscriptionId,
} from "./protocol/protocol";
import {
  MessageWriter,
  MessageDefinitionMap,
  Publication,
  ResolvedChannel,
  ResolvedService,
} from "./types";
import { webSocketBackend } from "./webSocketBackend";
import {
  isWebTransportUrl,
  mayAskForLocalNetwork,
  webSocketUrlOf,
  webTransportBackend,
} from "./webTransportBackend";

// FoxgloveClient emits this for an error event that carries no error
const OPAQUE_SOCKET_ERROR = "WebSocket error";

const log = Log.getLogger(__dirname);
const textEncoder = new TextEncoder();
/** Message encodings whose schema, if any, is a JSON schema. */
const SELF_DESCRIBING_ENCODINGS = new Set(["json", "cbor", "msgpack"]);

/** Messages read ahead from the recording: received in (`from`, `until`], oldest first. */
type ReadAhead = { from: Time; until: Time; messages: MessageEvent[]; loading: boolean };

/** Replaying the recording reads this far ahead, once less than READ_AHEAD_MIN_NS is left. */
const READ_AHEAD_NS = 2_000_000_000n;
const READ_AHEAD_MIN_NS = 1_000_000_000n;
/** How often history playback advances, in ms. */
const HISTORY_TICK_MS = 16;
/** A server clock that hasn't ticked for this long, while messages arrive, is reported as stale. */
const CLOCK_STALE_MS = 3000;
/** While reviewing history, live data only moves the timeline's end; update it this often, in ms. */
const REVIEW_EMIT_MS = 1000;

/** How often the browser heap is checked, in ms. */
const HEAP_CHECK_MS = 5000;
const MIB = 1024 * 1024;

const secToNs = (sec: number) => BigInt(Math.round(sec * 1e9));

/** Chrome-only (`performance.memory`); undefined elsewhere. */
const readHeapUsage = (): HeapUsage | undefined =>
  (performance as { memory?: HeapUsage } | undefined)?.memory;

/** An attempt that hasn't connected in this long is aborted and tried again. */
const CONNECT_TIMEOUT_MS = 10_000;
/**
 * The first attempt's limit until a connection ever opened, doubling with each try up to
 * CONNECT_TIMEOUT_MS. A connect over a slow relayed path still fits in it (a few round trips).
 */
export const FIRST_CONNECT_TIMEOUT_MS = 2500;

/**
 * Nothing received for this long: ask the server for an answer. A dead mobile link can leave the
 * socket open (half-open) for minutes before the browser notices.
 */
export const LINK_SILENCE_MS = 10_000;
/**
 * No answer this long after asking: the link is dead, reconnect. The answer queues behind whatever
 * the server sent before it, and the browser can't see a frame until all of it arrived: a large
 * message (e.g. a latched map) on a slow link looks dead. So each drop for a missing answer doubles
 * the time the next answer gets, up to {@link MAX_LINK_PROBE_TIMEOUT_MS}. An answer that comes
 * within this time sets it back, and so does data streaming without a silence for
 * STABLE_CONNECTION_MS: otherwise a few real dropouts would leave dead links found slowly for the
 * rest of the session.
 */
export const LINK_PROBE_TIMEOUT_MS = 10_000;
export const MAX_LINK_PROBE_TIMEOUT_MS = 160_000;
/** Asset request id of the link probe; real requests count up from 1. */
const LINK_PROBE_REQUEST_ID = 0;

/** Alerts about advertised channels: they stay while the channel does, across a session reset. */
const isChannelAlert = (id: string) =>
  id.startsWith("schema:") || id.startsWith("duplicate-topic:");

export default class FoxgloveWebSocketPlayer implements Player {
  readonly #sourceId: string;

  #transport: LiveConnectionBackend;
  #url: string; // WebSocket URL.
  #directHost: string | undefined;
  /**
   * The other way to reach the same bridge, tried when `#transport` can't connect and kept once it
   * did: a link the bridge printed for WebTransport also works over WebSocket.
   */
  #alternative?: { transport: LiveConnectionBackend; url: string };
  /** Why `#transport` couldn't connect, while the alternative is tried */
  #firstFailure?: { retryable?: boolean; reason?: string };
  /** Name the server gives itself, once known. */
  #serverName?: string;
  #name: string;
  #client?: FoxgloveClient; // The client when we're connected.
  #id: string = randomUUID(); // Unique ID for this player session.
  /** The id in the last state the app got; the app starts over when it changes. */
  #emittedId?: string;
  /** Capabilities of the current connection; undefined until its serverInfo. */
  #serverCapabilities?: string[];
  #playerCapabilities: (typeof PLAYER_CAPABILITIES)[keyof typeof PLAYER_CAPABILITIES][] = [];
  #supportedEncodings?: string[];
  #listener?: (arg0: PlayerState) => Promise<void>; // Listener for _emitState().
  #closed: boolean = false; // Whether the player has been completely closed using close().
  #topics?: Topic[]; // Topics as published by the WebSocket.
  #topicsStats = new Map<string, TopicStats>(); // Topic names to topic statistics, mutated in place.
  #emittedTopicsStats = new Map<string, TopicStats>(); // Copy of #topicsStats from the last emit.
  #topicsStatsChanged = false;
  #datatypes: MessageDefinitionMap = new Map(); // Datatypes as published by the WebSocket.
  #receivedBytes: number = 0;
  #presence: PlayerPresence = PlayerPresence.INITIALIZING;
  #alerts = new PlayerAlertManager();
  // Messages that we'll send in the next emitState() call.
  readonly #parsedMessages = new LiveMessageQueue(LIVE_QUEUE_MAX_BYTES, this.#alerts);
  #numTimeSeeks = 0;
  #profile?: string;
  #urlState: PlayerState["urlState"];

  /** Earliest time seen */
  #startTime?: Time;
  /** Latest time seen */
  #endTime?: Time;
  /** Paused since panels were shown `#endTime`, which was the time they were live at. */
  #isEndOutdated = false;
  /* The most recent published time, if available */
  #clockTime?: Time;
  /* Flag indicating if the server publishes time messages */
  #serverPublishesTime = false;
  /** Reconnects since the last connection that got as far as serverInfo, for the backoff. */
  #reconnectAttempts = 0;
  /** Whether any connection opened yet; see {@link FIRST_CONNECT_TIMEOUT_MS}. */
  #hasConnected = false;
  #linkCheckInterval?: ReturnType<typeof setInterval>;
  /** When the current silence was answered with a probe. */
  #linkProbedAtMs?: number;
  /** How long a probe answer may take; see {@link LINK_PROBE_TIMEOUT_MS}. */
  #linkProbeTimeoutMs = LINK_PROBE_TIMEOUT_MS;
  /** Since when data has come without a silence long enough to probe, on this connection */
  #streamingSinceMs?: number;
  /** Topics panels subscribed to, connected or not */
  #requestedTopics = new Set<string>();
  /** Id of the newest playback control request; replies to older ones are ignored */
  #playbackRequestId = "";
  /* Flag indicating if the server advertises the `playbackControl` capability */
  #serverControlsPlayback = false;
  #isPlaying = true;
  #speed = 1;

  /** Rolling history of received messages, to pause, seek and play in while connected. */
  #history = new LiveHistoryBuffer({
    windowNs: secToNs(liveHistorySettings.getState().windowSec),
    maxBytes: liveHistorySettings.getState().maxMiB * MIB,
  });
  /** Limit imposed on the history while the browser heap is nearly full. */
  #heapLimitBytes?: number;
  #lastHeapCheckMs = 0;
  #unsubscribeHistorySettings: () => void;
  /** Playback position while reviewing history; undefined while live. */
  #historyCursor?: Time;
  /** Raw payload of each history message, released together with the message. */
  #rawByMessage = new WeakMap<MessageEvent, { data: Uint8Array; channel: ResolvedChannel }>();
  /** Wall time of the current connection, for session stats. */
  #connectedAtMs?: number;
  /** Records the current connection to browser storage; one file per connection. */
  #recorder?: LiveRecorder;
  /** Keeps the time around alerts as files of their own. */
  #clips = new AlertClips({
    history: this.#history,
    rawOf: (msg) => {
      const raw = this.#rawByMessage.get(msg);
      return raw && { data: raw.data, channel: raw.channel.record };
    },
    now: () => this.#getCurrentTime(),
    createRecorder: ({ label, onError, onBehind }) => {
      if (!supportsLiveRecording() || typeof Worker === "undefined") {
        throw new Error("This browser can't store recordings");
      }
      return new LiveRecorder({
        profile: this.#profile,
        source: { url: this.#url, serverName: this.#serverName },
        clip: label,
        onError,
        onBehind,
      });
    },
  });
  /** Set once the recorder couldn't be started, so it isn't retried for every message. */
  #recorderUnavailable = false;
  /** Newest message handed to panels, to catch them up after a pause. */
  #lastDelivered?: MessageEvent;
  /** Bumped by every seek, so a read of the recording for an older one is dropped. */
  #diskSeek = 0;
  /** While replaying data older than the history in memory: what was read ahead from the recording. */
  #diskAhead?: ReadAhead;
  #historyTimer?: ReturnType<typeof setTimeout>;
  #reviewEmitTimer?: ReturnType<typeof setTimeout>;
  #historyTickMs = 0;
  /** Wall time of the last server time message (or of connecting), to detect a stale clock. */
  #lastClockWallMs = Date.now();

  #unresolvedSubscriptions = new Set<string>();
  #resolvedSubscriptionsByTopic = new Map<string, SubscriptionId>();
  #resolvedSubscriptionsById = new Map<SubscriptionId, ResolvedChannel>();
  #channelsByTopic = new Map<string, ResolvedChannel>();
  #channelsById = new Map<ChannelId, ResolvedChannel>();
  /** Topic of each advertised channel that couldn't be parsed */
  #unsupportedChannels = new Map<ChannelId, string>();
  /** Until when (Date.now() ms) late data of each ended subscription is expected, not a bug */
  #recentlyCanceledSubscriptions = new Map<SubscriptionId, number>();
  #parameters = new Map<string, ParameterValue>();
  #getParameterInterval?: ReturnType<typeof setInterval>;
  #openTimeout?: ReturnType<typeof setInterval>;
  #connectionAttemptTimeout?: ReturnType<typeof setInterval>;
  #unresolvedPublications: AdvertiseOptions[] = [];
  #publicationsByTopic = new Map<string, Publication>();
  #serviceCallEncoding?: string;
  #servicesByName = new Map<string, ResolvedService>();
  #serviceResponseCbs = new Map<
    ServiceCallPayload["callId"],
    { resolve: (response: ServiceCallResponse) => void; reject: (error: Error) => void }
  >();
  /** Last publishers requested via setPublishers, re-advertised after a reconnect. */
  #requestedPublications: AdvertiseOptions[] = [];
  #publishedTopics?: Map<string, Set<string>>;
  #subscribedTopics?: Map<string, Set<string>>;
  #advertisedServices?: Map<string, Set<string>>;
  #serviceTypes = new Map<string, ServiceTypeInfo>();
  #nextServiceCallId = 0;
  #nextAssetRequestId = 0;
  #fetchAssetRequests = new Map<number, (response: FetchAssetResponse) => void>();
  #fetchedAssets = new Map<string, Promise<Asset>>();
  #parameterTypeByName = new Map<string, Parameter["type"]>();
  #messageSizes = new MessageSizeEstimator();

  public constructor({
    url,
    sourceId,
    transport,
    directHost,
  }: {
    url: string;
    sourceId: string;
    transport?: LiveConnectionBackend;
    /** The bridge's own address when `url` is a tunnel to it */
    directHost?: string;
  }) {
    this.#transport =
      transport ?? (isWebTransportUrl(url) ? webTransportBackend : webSocketBackend);
    this.#url = url;
    this.#directHost = directHost;
    const webSocketUrl = this.#transport === webTransportBackend ? webSocketUrlOf(url) : undefined;
    if (webSocketUrl != undefined) {
      this.#alternative = { transport: webSocketBackend, url: webSocketUrl };
    }
    this.#name = url;
    this.#sourceId = sourceId;
    this.#urlState = {
      sourceId: this.#sourceId,
      // Kept in the page's address, so a reload can move to WebTransport again
      parameters: directHost == undefined ? { url } : { url, directHost },
    };
    this.#open();
    this.#unsubscribeHistorySettings = liveHistorySettings.subscribe(({ windowSec, diskMiB }) => {
      if (diskMiB === 0) {
        this.#stopRecording();
      }
      this.#history.setWindow(secToNs(windowSec));
      this.#applyHistoryMemoryLimit();
      this.#emitState();
    });
  }

  /** Close an attempt that hangs, unless it waits for the user to answer Chrome's prompt. */
  async #abortAttempt(client: FoxgloveClient | undefined): Promise<void> {
    if (this.#transport === webTransportBackend && (await mayAskForLocalNetwork())) {
      // Once the prompt is answered, the browser's handshake timeout ends the attempt, or after
      // the handshake the backend's control stream timeout
      return;
    }
    if (this.#client === client && this.#connectedAtMs == undefined) {
      client?.close();
    }
  }

  #open = (): void => {
    if (this.#closed) {
      return;
    }
    if (this.#client != undefined) {
      throw new Error(`Attempted to open a second Foxglove WebSocket connection`);
    }
    log.info(`Opening connection to ${this.#url}`);

    const subprotocols = SUBPROTOCOLS;

    const ws = this.#transport.open(this.#url, subprotocols, this.#directHost);

    // Abort an attempt that hangs and try again. Until a connection has opened, give up sooner: a
    // network still coming up (a VPN waking on a phone) drops the first packets, and the browser
    // would wait out TCP's own retransmits on that attempt while a new one gets through.
    this.#connectionAttemptTimeout = setTimeout(
      () => {
        void this.#abortAttempt(this.#client);
      },
      this.#hasConnected
        ? CONNECT_TIMEOUT_MS
        : Math.min(CONNECT_TIMEOUT_MS, FIRST_CONNECT_TIMEOUT_MS * 2 ** this.#reconnectAttempts),
    );

    // Browsers reject a mixed-content socket with an error before closing it: Chrome and Firefox
    // say "insecure" ("An insecure WebSocket connection may not be initiated…", "The operation is
    // insecure."); Safari's error carries no message. Chrome and Firefox also fail unreachable
    // servers without a message, so a bare error only means "blocked" in other browsers.
    let opened = false;
    let blockedAsMixedContent = false;

    // Each socket gets its own client; close() disposes it, so no handler runs after that.
    this.#client = new FoxgloveClient({
      ws,
      handlers: {
        open: () => {
          opened = true;
          this.#firstFailure = undefined;
          this.#hasConnected = true;
          if (this.#connectionAttemptTimeout != undefined) {
            clearTimeout(this.#connectionAttemptTimeout);
          }
          this.#presence = PlayerPresence.PRESENT;
          // The session (history, paused position, stats) stays until serverInfo names a new one
          this.#playerCapabilities = []; // serverInfo re-adds what this connection supports
          this.#connectedAtMs = Date.now();
          this.#lastClockWallMs = Date.now(); // the clock wasn't stale while disconnected
          // The recorder lives as long as the session, so its recording can be read back; one that
          // failed is replaced, a new connection tries recording again
          if (this.#recorder?.failed() === true) {
            this.#stopRecording();
          }
          this.#recorderUnavailable = false;
          // Alerts about the last connection; the new one reports its channels and status again
          this.#alerts.clear();
          this.#dropConnectionState();
          this.#linkProbedAtMs = undefined;
          this.#streamingSinceMs = undefined;
          clearInterval(this.#linkCheckInterval);
          this.#linkCheckInterval = setInterval(this.#checkLink, 1000);

          // Re-assign members that are emitted as player state
          this.#profile = undefined;
          this.#publishedTopics = undefined;
          this.#subscribedTopics = undefined;
          this.#advertisedServices = undefined;
          this.#serviceTypes = new Map();
          this.#datatypes = new Map();
          this.#parameters = new Map();
        },

        error: (err) => {
          log.error(err);
          if (opened || this.#transport !== webSocketBackend || !isMixedContentWs(this.#url)) {
            return;
          }
          const message = (err as unknown as undefined | { message?: unknown })?.message;
          // FoxgloveClient turns an error event without payload into Error("WebSocket error")
          blockedAsMixedContent =
            typeof message === "string" && message !== OPAQUE_SOCKET_ERROR
              ? /insecure/i.test(message)
              : !/\b(Chrome|Chromium|Firefox)\//.test(navigator.userAgent);
        },

        // Note: We've observed closed being called not only when an already open connection is closed
        // but also when a new connection fails to open
        //
        // Note: We explicitly avoid clearing state like start/end times, datatypes, etc to preserve
        // this during a disconnect event. Any necessary state clearing is handled once a new connection
        // is established
        close: (event) => {
          log.info("Connection closed:", event);
          let close = event as { retryable?: boolean; reason?: string } | undefined;
          let terminal = close?.retryable === false;
          this.#presence = terminal ? PlayerPresence.ERROR : PlayerPresence.RECONNECTING;
          this.#clips.finish();
          // Finish the file; the next connection records to a new one in the same recorder
          void this.#recorder?.close().catch((error: unknown) => {
            log.error("Failed to finish the live recording", error);
          });
          if (
            this.#connectedAtMs != undefined &&
            Date.now() - this.#connectedAtMs >= STABLE_CONNECTION_MS
          ) {
            // Only a connection that stayed up resets the backoff: a server that drops every client
            // right after serverInfo is retried ever more slowly
            this.#reconnectAttempts = 0;
          }
          this.#connectedAtMs = undefined;
          clearInterval(this.#linkCheckInterval);
          this.#linkCheckInterval = undefined;

          if (this.#getParameterInterval != undefined) {
            clearInterval(this.#getParameterInterval);
            this.#getParameterInterval = undefined;
          }
          if (this.#connectionAttemptTimeout != undefined) {
            clearTimeout(this.#connectionAttemptTimeout);
          }

          this.#client = undefined;
          this.#serverControlsPlayback = false;
          this.#dropConnectionState();

          if (
            this.#transport === webSocketBackend &&
            close?.reason === PROXY_MISSING_REASON &&
            !terminal
          ) {
            // No extension: try the browser's own connection first. It works when the site may load
            // insecure content, and Chrome may first ask for local network access. Only explain the
            // block if that fails too.
            this.#emitState();
            this.#openTimeout = setTimeout(this.#open, 0);
            return;
          }
          if (!opened && this.#alternative) {
            const failed = { transport: this.#transport, url: this.#url };
            this.#transport = this.#alternative.transport;
            this.#url = this.#alternative.url;
            this.#alternative = failed;
            if (this.#firstFailure == undefined) {
              this.#firstFailure = close ?? {};
              this.#presence = PlayerPresence.RECONNECTING;
              this.#emitState();
              this.#openTimeout = setTimeout(this.#open, 0);
              return;
            }
            // Neither works: report why the first one, which is next again, didn't. Keep trying unless
            // both are hopeless.
            terminal &&= this.#firstFailure.retryable === false;
            close = this.#firstFailure;
            blockedAsMixedContent = false;
            this.#firstFailure = undefined;
            this.#presence = terminal ? PlayerPresence.ERROR : PlayerPresence.RECONNECTING;
          }
          if (terminal) {
            this.#alerts.addAlert("ws:connection-failed", {
              severity: "error",
              message: close?.reason ?? "Connection failed",
            });
          } else if (blockedAsMixedContent) {
            this.#alerts.addAlert("ws:connection-failed", {
              severity: "error",
              message: "Your browser blocked ws:// from this https page",
              tip: `Browsers only allow unencrypted ws:// connections from an https page to localhost. Install the Digitalis proxy extension (${PROXY_EXTENSION_URL}), allow "Insecure content" in this site's settings, or serve ${this.#url} over wss://. Then reload the page.`,
              guide: { type: "wsMixedContent", url: this.#url },
            });
          } else if (this.#transport === webTransportBackend) {
            const needsExtension =
              this.#alternative != undefined && isMixedContentWs(this.#alternative.url);
            this.#alerts.addAlert("ws:connection-failed", {
              severity: "error",
              message:
                close?.reason != undefined && close.reason !== ""
                  ? close.reason
                  : "Connection failed",
              tip: `Check that the bridge at ${this.#url.replace(/#.*/, "")} is running and reachable over UDP, and that this site may access your local network (see the browser's site settings). A link with #sha256= stops working when the bridge renews its certificate: open the link it prints now.${needsExtension ? ` Where UDP is blocked, the Digitalis proxy extension (${PROXY_EXTENSION_URL}) lets it connect over WebSocket instead.` : ""}`,
            });
          } else {
            this.#alerts.addAlert("ws:connection-failed", {
              severity: "error",
              message: "Connection failed",
              tip: `Check that the WebSocket server at ${
                this.#url
              } is reachable and supports protocol version one of: ${subprotocols.join(", ")}.`,
            });
          }

          this.#emitState();
          if (!terminal) {
            this.#openTimeout = setTimeout(this.#open, reconnectDelayMs(this.#reconnectAttempts++));
          }
        },

        serverInfo: (event) => {
          // A server without a session id may have restarted: start over, as for a new session
          const newSessionId = event.sessionId ?? randomUUID();
          if (this.#id !== newSessionId) {
            this.#resetSessionState();
            // The app drops its subscriptions with an id it has seen and sends them again: subscribing
            // to the old ones now would be undone right away (latched topics sent twice)
            if (this.#emittedId != undefined && this.#emittedId !== newSessionId) {
              this.#unresolvedSubscriptions.clear();
            }
          }

          if (!Array.isArray(event.capabilities)) {
            this.#alerts.addAlert("ws:invalid-capabilities", {
              severity: "warn",
              message: `Server sent an invalid or missing capabilities field: '${event.capabilities}'`,
            });
          }

          this.#id = newSessionId;
          this.#name = `${this.#url}\n${event.name}`;
          this.#serverName = event.name;
          const publishedTime = this.#serverPublishesTime;
          this.#serverCapabilities = Array.isArray(event.capabilities) ? event.capabilities : [];
          this.#serverPublishesTime = this.#serverCapabilities.includes(ServerCapability.time);
          this.#supportedEncodings = event.supportedEncodings;
          // A repeated serverInfo on the same connection replaces what the previous one set up
          this.#playerCapabilities = [];
          if (this.#getParameterInterval != undefined) {
            clearInterval(this.#getParameterInterval);
            this.#getParameterInterval = undefined;
          }
          this.#datatypes = new Map();
          // Channels advertised before it keep their types
          this.#updateDataTypes(
            Array.from(
              this.#channelsByTopic.values(),
              ({ parsedChannel }) => parsedChannel.datatypes,
            ),
          );

          // A clock taken from wall time gives way to the server's. The server's own clock of this
          // session stays, so a reconnect doesn't move the timeline until its next time message.
          if (this.#serverPublishesTime && !publishedTime) {
            this.#clockTime = undefined;
          }

          const maybeRosDistro = event.metadata?.["ROS_DISTRO"];
          if (maybeRosDistro) {
            const rosDistro = maybeRosDistro;
            const isRos1 = ["melodic", "noetic"].includes(rosDistro);
            this.#profile = isRos1 ? "ros1" : "ros2";

            // Add common ROS message definitions
            const rosDataTypes = isRos1 ? CommonRosTypes.ros1 : ros2CommonDatatypes(rosDistro);

            this.#updateDataTypes([new Map(Object.entries(rosDataTypes))]);
          }

          if (event.capabilities.includes(ServerCapability.clientPublish)) {
            this.#playerCapabilities = this.#playerCapabilities.concat(
              PLAYER_CAPABILITIES.advertise,
            );
            this.#setupPublishers();
          }
          if (event.capabilities.includes(ServerCapability.services)) {
            // Only the fallback for services that don't name their encodings; a service that can't
            // be called gets its own alert when advertised
            this.#serviceCallEncoding = event.supportedEncodings?.find((e) =>
              SUPPORTED_SERVICE_ENCODINGS.includes(e),
            );
            this.#playerCapabilities = this.#playerCapabilities.concat(
              PLAYER_CAPABILITIES.callServices,
            );
          }

          if (event.capabilities.includes(ServerCapability.parameters)) {
            this.#playerCapabilities = this.#playerCapabilities.concat(
              PLAYER_CAPABILITIES.getParameters,
              PLAYER_CAPABILITIES.setParameters,
            );

            // Periodically request all available parameters.
            this.#getParameterInterval = setInterval(() => {
              this.#client?.getParameters([], GET_ALL_PARAMS_REQUEST_ID);
            }, GET_ALL_PARAMS_PERIOD_MS);

            this.#client?.getParameters([], GET_ALL_PARAMS_REQUEST_ID);
          }

          if (event.capabilities.includes(ServerCapability.connectionGraph)) {
            this.#client?.subscribeConnectionGraph();
          }

          if (event.capabilities.includes(ServerCapability.assets)) {
            this.#playerCapabilities = this.#playerCapabilities.concat(PLAYER_CAPABILITIES.assets);
          }

          const { dataStartTime, dataEndTime } = event;
          const wasControllingPlayback = this.#serverControlsPlayback;
          this.#dropPlaybackCapabilities();
          this.#serverControlsPlayback =
            event.capabilities.includes(ServerCapability.playbackControl) &&
            dataStartTime != undefined &&
            dataEndTime != undefined &&
            compare(dataStartTime, dataEndTime) <= 0;
          if (this.#serverControlsPlayback) {
            this.#clearHistory();
            this.#startTime = dataStartTime;
            this.#endTime = dataEndTime;
            this.#clockTime ??= dataStartTime;
            this.#playerCapabilities = this.#playerCapabilities.concat(
              PLAYER_CAPABILITIES.playbackControl,
              PLAYER_CAPABILITIES.setSpeed,
            );
          } else {
            if (wasControllingPlayback) {
              this.#startTime = undefined;
              this.#endTime = undefined;
            }
            this.#playerCapabilities = this.#playerCapabilities.concat(
              PLAYER_CAPABILITIES.playbackControl,
              PLAYER_CAPABILITIES.setSpeed,
              PLAYER_CAPABILITIES.liveHistory,
            );
          }

          this.#emitState();
        },

        status: (event) => {
          const msg = `FoxgloveWebSocket: ${event.message}`;
          if (event.level === StatusLevel.INFO) {
            log.info(msg);
          } else if (event.level === StatusLevel.WARNING) {
            log.warn(msg);
          } else {
            log.error(msg);
          }

          const alert: PlayerAlert = {
            message: event.message,
            severity: statusLevelToAlertSeverity(event.level),
          };

          if (event.message === "Send buffer limit reached") {
            alert.tip =
              "Server is dropping messages to the client. Check if you are subscribing to large or frequent topics or adjust your server send buffer limit.";
          }

          // By id when the server gives one, so removeStatus can clear it; ids and values in the
          // text would otherwise make every repeat a new alert
          this.#alerts.addAlert(`status:${event.id ?? event.message}`, alert);
          this.#emitState();
        },

        advertise: (newChannels) => {
          const newDatatypes: MessageDefinitionMap[] = [];
          for (const channel of newChannels) {
            if (_.isEqual(this.#channelsById.get(channel.id)?.channel, channel)) {
              continue; // advertised again unchanged: keep its subscription
            }
            // An id advertised again with another topic or schema replaces its channel
            this.#removeChannel(channel.id);
            let parsedChannel;
            let schema;
            try {
              let schemaEncoding;
              let schemaData;
              if (
                SELF_DESCRIBING_ENCODINGS.has(channel.encoding) &&
                (channel.schemaEncoding == undefined || channel.schemaEncoding === "jsonschema")
              ) {
                schemaEncoding = "jsonschema";
                schemaData = textEncoder.encode(channel.schema);
              } else if (
                SELF_DESCRIBING_ENCODINGS.has(channel.encoding) &&
                channel.schemaEncoding === ""
              ) {
                schemaEncoding = "";
                schemaData = new Uint8Array();
              } else if (
                channel.encoding === "capnproto" &&
                (channel.schemaEncoding == undefined || channel.schemaEncoding === "capnproto")
              ) {
                schemaEncoding = "capnproto";
                schemaData = Uint8Array.fromBase64(channel.schema);
              } else if (
                channel.encoding === "protobuf" &&
                (channel.schemaEncoding == undefined || channel.schemaEncoding === "protobuf")
              ) {
                schemaEncoding = "protobuf";
                schemaData = Uint8Array.fromBase64(channel.schema);
              } else if (
                channel.encoding === "flatbuffer" &&
                (channel.schemaEncoding == undefined || channel.schemaEncoding === "flatbuffer")
              ) {
                schemaEncoding = "flatbuffer";
                schemaData = Uint8Array.fromBase64(channel.schema);
              } else if (
                channel.encoding === "ros1" &&
                (channel.schemaEncoding == undefined || channel.schemaEncoding === "ros1msg")
              ) {
                schemaEncoding = "ros1msg";
                schemaData = textEncoder.encode(channel.schema);
              } else if (
                channel.encoding === "cdr" &&
                (channel.schemaEncoding == undefined ||
                  ["ros2idl", "ros2msg", "omgidl"].includes(channel.schemaEncoding))
              ) {
                schemaEncoding = channel.schemaEncoding ?? "ros2msg";
                schemaData = textEncoder.encode(channel.schema);
              } else {
                const msg = channel.schemaEncoding
                  ? `Unsupported combination of message / schema encoding: (${channel.encoding} / ${channel.schemaEncoding})`
                  : `Unsupported message encoding ${channel.encoding}`;
                throw new Error(msg);
              }
              schema = { name: channel.schemaName, encoding: schemaEncoding, data: schemaData };
              parsedChannel = parseChannel({ messageEncoding: channel.encoding, schema });
            } catch (error) {
              this.#unsupportedChannels.set(channel.id, channel.topic);
              this.#alerts.addAlert(`schema:${channel.topic}`, {
                severity: "error",
                message: `Failed to parse channel schema on ${channel.topic}`,
                error: toError(error),
              });
              this.#emitState();
              continue;
            }
            const resolvedChannel = {
              channel,
              parsedChannel,
              record: { topic: channel.topic, messageEncoding: channel.encoding, schema },
            };
            // Every channel is kept by id; the first on a topic is the one panels get, and another
            // takes over once it goes
            this.#channelsById.set(channel.id, resolvedChannel);
            const existingChannel = this.#channelsByTopic.get(channel.topic);
            if (existingChannel && existingChannel.channel.id !== channel.id) {
              this.#alerts.addAlert(`duplicate-topic:${channel.topic}`, {
                severity: "error",
                message: `Multiple channels advertise the same topic: ${channel.topic} (${existingChannel.channel.id} and ${channel.id})`,
              });
              this.#emitState();
              continue;
            }
            this.#channelsByTopic.set(channel.topic, resolvedChannel);
            newDatatypes.push(parsedChannel.datatypes);
          }
          this.#updateDataTypes(newDatatypes);
          this.#updateTopics();
          this.#emitState();
          this.#processUnresolvedSubscriptions();
        },

        unadvertise: (removedChannels) => {
          for (const id of removedChannels) {
            if (!this.#removeChannel(id)) {
              this.#alerts.addAlert(`unadvertise:${id}`, {
                severity: "error",
                message: `Server unadvertised channel ${id} that was not advertised`,
              });
            }
          }
          this.#updateTopics();
          this.#emitState();
          this.#processUnresolvedSubscriptions();
        },

        message: (subscriptionId, timestamp, data) => {
          const chanInfo = this.#resolvedSubscriptionsById.get(subscriptionId);
          if (!chanInfo) {
            const canceledUntil = this.#recentlyCanceledSubscriptions.get(subscriptionId);
            const wasRecentlyCanceled = canceledUntil != undefined && canceledUntil > Date.now();
            if (canceledUntil != undefined && !wasRecentlyCanceled) {
              this.#recentlyCanceledSubscriptions.delete(subscriptionId);
            }
            if (!wasRecentlyCanceled) {
              this.#alerts.addAlert(`message-missing-subscription:${subscriptionId}`, {
                severity: "warn",
                message: `Received message on unknown subscription id: ${subscriptionId}. This might be a WebSocket server bug.`,
              });
              this.#emitState();
            }
            return;
          }

          try {
            this.#receivedBytes += data.byteLength;
            const receiveTime = this.#getCurrentTime();
            const topic = chanInfo.channel.topic;
            const deserializedMessage = chanInfo.parsedChannel.deserialize(data);

            const msgSizeEstimate = this.#messageSizes.estimate(
              topic,
              data.byteLength,
              deserializedMessage,
            );

            // The history also keeps the received bytes (for export and recording), so count both.
            const sizeInBytes = this.#serverControlsPlayback
              ? Math.max(data.byteLength, msgSizeEstimate)
              : msgSizeEstimate + data.byteLength;
            const msgEvent: MessageEvent = {
              topic,
              receiveTime,
              // The server's log time for the message (e.g. when it was recorded or published)
              publishTime: fromNanoSec(timestamp),
              message: deserializedMessage,
              sizeInBytes,
              schemaName: chanInfo.channel.schemaName,
            };
            if (!this.#serverControlsPlayback) {
              this.#history.add(msgEvent);
              this.#rawByMessage.set(msgEvent, { data, channel: chanInfo });
              this.#recordingFor()?.record(
                chanInfo.record,
                receiveTime,
                data,
                msgEvent.publishTime,
              );
              this.#clips.add(
                { data, channel: chanInfo.record },
                receiveTime,
                fromNanoSec(timestamp),
              );
            }
            // While reviewing history, new messages only go into the history.
            if (this.#historyCursor == undefined) {
              this.#parsedMessages.push(msgEvent);
            }

            // Update the message count for this topic
            let stats = this.#topicsStats.get(topic);
            if (!stats) {
              stats = { numMessages: 0 };
              this.#topicsStats.set(topic, stats);
            }
            stats.numMessages++;
            stats.lastReceivedMs = Date.now();
            this.#topicsStatsChanged = true;
          } catch (error) {
            this.#alerts.addAlert(`message:${chanInfo.channel.topic}`, {
              severity: "error",
              message: `Failed to parse message on ${chanInfo.channel.topic}`,
              error: toError(error),
            });
          }
          this.#emitLiveData();
        },

        time: (timestamp) => {
          if (!this.#serverPublishesTime) {
            return;
          }

          const time = fromNanoSec(timestamp);
          this.#lastClockWallMs = Date.now();
          const clockReset = this.#clockTime != undefined && isLessThan(time, this.#clockTime);
          if (clockReset) {
            this.#numTimeSeeks++;
            this.#parsedMessages.clear();
            // The clock was reset (e.g. a simulation or bag restarted): the history no longer fits.
            if (!this.#serverControlsPlayback) {
              this.#clearHistory();
              this.#startTime = undefined;
              if (!this.#isPlaying) {
                this.#historyCursor = time; // stay paused, at the new clock
              }
            }
          }

          // Override any previous start/end time when we set a clockTime for the first time which means
          // we've received the first "time" event and know the server controlled time.
          if (!this.#clockTime && !this.#serverControlsPlayback) {
            this.#startTime = time;
            this.#endTime = time;
          }

          this.#clockTime = time;
          if (clockReset) {
            this.#emitState();
          } else {
            this.#emitLiveData();
          }
        },

        parameterValues: ({ parameters, id }) => {
          const mappedParameters = parameters.map((param) => {
            return param.type === "byte_array" && typeof param.value === "string"
              ? {
                  ...param,
                  value: Uint8Array.fromBase64(param.value),
                }
              : param;
          });
          // A parameter without a value has been unset
          const setParameters = mappedParameters.filter((param) => param.value != undefined);
          const newParameters = setParameters.filter((param) => !this.#parameters.has(param.name));
          const canSubscribe =
            this.#serverCapabilities?.includes(ServerCapability.parametersSubscribe) === true;

          if (id === GET_ALL_PARAMS_REQUEST_ID) {
            // Reset params
            const previousNames = this.#parameters.keys();
            this.#parameters = new Map(setParameters.map((param) => [param.name, param.value]));
            this.#parameterTypeByName = new Map(
              setParameters.map((p) => [p.name, p.type] as const),
            );
            const droppedNames = Array.from(previousNames).filter(
              (name) => !this.#parameters.has(name),
            );
            if (droppedNames.length > 0 && canSubscribe) {
              this.#client?.unsubscribeParameterUpdates(droppedNames);
            }
          } else {
            // Update params
            const updatedParameters = new Map(this.#parameters);
            for (const param of mappedParameters) {
              if (param.value == undefined) {
                updatedParameters.delete(param.name);
                this.#parameterTypeByName.delete(param.name);
              } else {
                updatedParameters.set(param.name, param.value);
                this.#parameterTypeByName.set(param.name, param.type);
              }
            }
            this.#parameters = updatedParameters;
          }

          this.#emitState();

          if (newParameters.length > 0 && canSubscribe) {
            // Subscribe to value updates of new parameters
            this.#client?.subscribeParameterUpdates(newParameters.map((p) => p.name));
          }
        },

        advertiseServices: (services) => {
          let defaultSchemaEncoding = "";
          if (this.#serviceCallEncoding === "json") {
            defaultSchemaEncoding = "jsonschema";
          } else if (this.#serviceCallEncoding === "ros1") {
            defaultSchemaEncoding = "ros1msg";
          } else if (this.#serviceCallEncoding === "cdr") {
            defaultSchemaEncoding = "ros2msg";
          }

          const serviceTypes = new Map(this.#serviceTypes);
          for (const service of services) {
            const serviceAlertId = `service:${service.id}`;
            // If not explicitly given, derive request / response type name from the service type
            // (according to ROS convention).
            const requestType = service.request?.schemaName ?? `${service.type}_Request`;
            const responseType = service.response?.schemaName ?? `${service.type}_Response`;
            const requestMsgEncoding = service.request?.encoding ?? this.#serviceCallEncoding ?? "";
            const responseMsgEncoding =
              service.response?.encoding ?? this.#serviceCallEncoding ?? "";

            // Note: The `requestSchema` and `responseSchema` fields are deprecated in the protocol.
            // However, they are still required for compatibility with Foxglove Bridge.
            // We are temporarily reintroducing support for these fields to avoid blocking users.
            // This usage should be removed once Foxglove Bridge transitions away from these deprecated fields.
            try {
              if (
                // eslint-disable-next-line @typescript-eslint/no-deprecated
                (service.request == undefined && service.requestSchema == undefined) ||
                // eslint-disable-next-line @typescript-eslint/no-deprecated
                (service.response == undefined && service.responseSchema == undefined)
              ) {
                throw new Error(
                  "Invalid service definition, at least one required field is missing",
                );
              } else if (
                !defaultSchemaEncoding &&
                (service.request == undefined || service.response == undefined)
              ) {
                throw new Error("Cannot determine service request or response schema encoding");
              } else if (!SUPPORTED_SERVICE_ENCODINGS.includes(requestMsgEncoding)) {
                const supportedEncodingsStr = SUPPORTED_SERVICE_ENCODINGS.join(", ");
                throw new Error(
                  `Unsupported service request message encoding. ${requestMsgEncoding} not in list of supported encodings [${supportedEncodingsStr}]`,
                );
              }

              const parseChannelOptions = { allowEmptySchema: true };
              const parsedRequest = parseChannel(
                {
                  messageEncoding: requestMsgEncoding,
                  schema: {
                    name: requestType,
                    encoding: service.request?.schemaEncoding ?? defaultSchemaEncoding,
                    // eslint-disable-next-line @typescript-eslint/no-deprecated
                    data: textEncoder.encode(service.request?.schema ?? service.requestSchema),
                  },
                },
                parseChannelOptions,
              );
              const parsedResponse = parseChannel(
                {
                  messageEncoding: responseMsgEncoding,
                  schema: {
                    name: responseType,
                    encoding: service.response?.schemaEncoding ?? defaultSchemaEncoding,
                    // eslint-disable-next-line @typescript-eslint/no-deprecated
                    data: textEncoder.encode(service.response?.schema ?? service.responseSchema),
                  },
                },
                parseChannelOptions,
              );
              const requestMsgDef = rosDatatypesToMessageDefinition(
                parsedRequest.datatypes,
                requestType,
              );
              let requestMessageWriter: MessageWriter | undefined;
              if (requestMsgEncoding === "ros1") {
                requestMessageWriter = new Ros1MessageWriter(requestMsgDef);
              } else if (requestMsgEncoding === "cdr") {
                requestMessageWriter = new Ros2MessageWriter(requestMsgDef);
              } else if (requestMsgEncoding === "json") {
                requestMessageWriter = new JsonMessageWriter();
              }
              if (!requestMessageWriter) {
                // Should never go here as we sanity-checked the encoding already above
                throw new Error(
                  `Unsupported service request message encoding ${requestMsgEncoding}`,
                );
              }

              // Add type definitions for service response and request
              this.#updateDataTypes([parsedRequest.datatypes, parsedResponse.datatypes]);

              const resolvedService: ResolvedService = {
                service,
                parsedResponse,
                requestMessageWriter,
                requestMsgEncoding,
                responseMsgEncoding,
              };
              this.#servicesByName.set(service.name, resolvedService);
              serviceTypes.set(service.name, {
                type: service.type,
                requestSchemaName: requestType,
                responseSchemaName: responseType,
              });
              this.#alerts.removeAlert(serviceAlertId);

              // Issue a warning to users if the service relies on deprecated fields (`requestSchema` or `responseSchema`).
              // This highlights the need for migration, as these fields will be removed in future versions.

              // eslint-disable-next-line @typescript-eslint/no-deprecated
              if (service.requestSchema || service.responseSchema) {
                this.#alerts.addAlert(serviceAlertId, {
                  severity: "warn",
                  message: `Service ${service.name}`,
                  error: new Error(
                    `requestSchema and responseSchema are deprecated and will not be supported in future versions of ${APP_CONFIG.productName}`,
                  ),
                });
              }
            } catch (error) {
              this.#alerts.addAlert(serviceAlertId, {
                severity: "error",
                message: `Failed to parse service ${service.name}`,
                error: toError(error),
              });
            }
          }
          this.#serviceTypes = serviceTypes;
          this.#emitState();
        },

        unadvertiseServices: (serviceIds) => {
          let needsStateUpdate = false;
          for (const serviceId of serviceIds) {
            const service = [...this.#servicesByName.values()].find(
              (srv) => srv.service.id === serviceId,
            );
            if (service) {
              this.#servicesByName.delete(service.service.name);
              this.#serviceTypes = new Map(this.#serviceTypes);
              this.#serviceTypes.delete(service.service.name);
              needsStateUpdate = true;
            }
            const serviceAlertId = `service:${serviceId}`;
            needsStateUpdate = this.#alerts.removeAlert(serviceAlertId) || needsStateUpdate;
          }
          if (needsStateUpdate) {
            this.#emitState();
          }
        },

        serviceCallResponse: (response) => {
          const responseCallback = this.#serviceResponseCbs.get(response.callId)?.resolve;
          if (!responseCallback) {
            this.#alerts.addAlert(`callService:${response.callId}`, {
              severity: "error",
              message: `Received a response for a service for which no callback was registered`,
            });
            return;
          }
          responseCallback(response);
          this.#serviceResponseCbs.delete(response.callId);
        },

        connectionGraphUpdate: (event) => {
          if (event.publishedTopics.length > 0 || event.removedTopics.length > 0) {
            const newMap = new Map<string, Set<string>>(this.#publishedTopics ?? new Map());
            for (const { name, publisherIds } of event.publishedTopics) {
              newMap.set(name, new Set(publisherIds));
            }
            event.removedTopics.forEach((topic) => newMap.delete(topic));
            this.#publishedTopics = newMap;
          }
          if (event.subscribedTopics.length > 0 || event.removedTopics.length > 0) {
            const newMap = new Map<string, Set<string>>(this.#subscribedTopics ?? new Map());
            for (const { name, subscriberIds } of event.subscribedTopics) {
              newMap.set(name, new Set(subscriberIds));
            }
            event.removedTopics.forEach((topic) => newMap.delete(topic));
            this.#subscribedTopics = newMap;
          }
          if (event.advertisedServices.length > 0 || event.removedServices.length > 0) {
            const newMap = new Map<string, Set<string>>(this.#advertisedServices ?? new Map());
            for (const { name, providerIds } of event.advertisedServices) {
              newMap.set(name, new Set(providerIds));
            }
            event.removedServices.forEach((service) => newMap.delete(service));
            this.#advertisedServices = newMap;
          }

          this.#emitState();
        },

        fetchAssetResponse: (response) => {
          if (response.requestId === LINK_PROBE_REQUEST_ID) {
            return; // its arrival was all the link check needed
          }
          const responseCallback = this.#fetchAssetRequests.get(response.requestId);
          if (!responseCallback) {
            // e.g. a late answer to a request the last disconnect already failed
            log.warn(`Fetch asset response for unknown request ${response.requestId}`);
            return;
          }
          responseCallback(response);
          this.#fetchAssetRequests.delete(response.requestId);
        },

        serviceCallFailure: ({ callId, message }) => {
          this.#serviceResponseCbs.get(callId)?.reject(new Error(message));
          this.#serviceResponseCbs.delete(callId);
        },

        removeStatus: ({ statusIds }) => {
          let removed = false;
          for (const id of statusIds) {
            removed = this.#alerts.removeAlert(`status:${id}`) || removed;
          }
          if (removed) {
            this.#emitState();
          }
        },

        playbackState: (state) => {
          if (this.#serverControlsPlayback) {
            this.#handlePlaybackState(state);
          }
        },
      },
    });
  };

  /**
   * Once a second while connected: after a silence, ask the server for an answer, and if none
   * comes, drop the connection and reconnect. Servers that can't be asked (no parameters or assets)
   * may legitimately stay silent, so their silence isn't judged.
   */
  #checkLink = (): void => {
    const client = this.#client;
    if (!client) {
      return;
    }
    const nowMs = Date.now();
    if (nowMs - client.receivedAtMs < LINK_SILENCE_MS) {
      if (
        this.#linkProbedAtMs != undefined &&
        client.firstReceivedAtMs != undefined &&
        client.firstReceivedAtMs - this.#linkProbedAtMs < LINK_PROBE_TIMEOUT_MS
      ) {
        this.#linkProbeTimeoutMs = LINK_PROBE_TIMEOUT_MS; // a prompt answer: the link is fast again
      }
      this.#linkProbedAtMs = undefined;
      this.#streamingSinceMs ??= nowMs;
      if (nowMs - this.#streamingSinceMs >= STABLE_CONNECTION_MS) {
        this.#linkProbeTimeoutMs = LINK_PROBE_TIMEOUT_MS; // streaming steadily: fast again
      }
      return;
    }
    this.#streamingSinceMs = undefined;
    const capabilities = this.#serverCapabilities;
    if (this.#linkProbedAtMs == undefined) {
      this.#linkProbedAtMs = nowMs;
      client.firstReceivedAtMs = undefined; // the answer, or whatever ends the silence first
      if (capabilities?.includes(ServerCapability.parameters) === true) {
        client.getParameters([], GET_ALL_PARAMS_REQUEST_ID);
      } else if (capabilities?.includes(ServerCapability.assets) === true) {
        client.fetchAsset("", LINK_PROBE_REQUEST_ID);
      } else if (capabilities != undefined) {
        this.#linkProbedAtMs = undefined; // nothing to ask
      }
      // Without serverInfo yet, nothing to ask either, but a server that stays silent is dead
      return;
    }
    if (nowMs - this.#linkProbedAtMs >= this.#linkProbeTimeoutMs) {
      this.#linkProbeTimeoutMs = Math.min(this.#linkProbeTimeoutMs * 2, MAX_LINK_PROBE_TIMEOUT_MS);
      const silentSec = Math.round((nowMs - client.receivedAtMs) / 1000);
      log.warn(`No data from ${this.#url} for ${silentSec} s, reconnecting`);
      client.dispose({ code: 1006, reason: `No data for ${silentSec} s`, wasClean: false });
    }
  };

  /** Data for a subscription that just ended may still be on its way: don't warn about it. */
  #ignoreLateMessages(subId: SubscriptionId): void {
    // An expiry, not a timer: a timer of a previous connection would end the suppression of the
    // same id, reused by the next connection's client
    this.#recentlyCanceledSubscriptions.set(
      subId,
      Date.now() + SUBSCRIPTION_WARNING_SUPPRESSION_MS,
    );
  }

  /**
   * Forgets an advertised channel: its subscription waits for another channel on the topic, which
   * takes over. Returns false for an id that isn't advertised.
   */
  #removeChannel(id: ChannelId): boolean {
    const unsupportedTopic = this.#unsupportedChannels.get(id);
    if (unsupportedTopic != undefined) {
      this.#unsupportedChannels.delete(id);
      if (![...this.#unsupportedChannels.values()].includes(unsupportedTopic)) {
        this.#alerts.removeAlert(`schema:${unsupportedTopic}`);
      }
      return true;
    }
    const chanInfo = this.#channelsById.get(id);
    if (!chanInfo) {
      return false;
    }
    for (const [subId, { channel }] of this.#resolvedSubscriptionsById) {
      if (channel.id === id) {
        this.#resolvedSubscriptionsById.delete(subId);
        this.#resolvedSubscriptionsByTopic.delete(channel.topic);
        // No unsubscribe: unadvertising a channel ends its subscriptions on the server, which
        // answers an unsubscribe for one with a "did not exist" warning. Data already on its
        // way may still arrive.
        this.#ignoreLateMessages(subId);
        this.#unresolvedSubscriptions.add(channel.topic);
      }
    }
    this.#channelsById.delete(id);
    const { topic } = chanInfo.channel;
    const others = [...this.#channelsById.values()].filter(
      ({ channel }) => channel.topic === topic,
    );
    if (this.#channelsByTopic.get(topic) === chanInfo) {
      if (others[0]) {
        this.#channelsByTopic.set(topic, others[0]);
        this.#updateDataTypes([others[0].parsedChannel.datatypes]);
      } else {
        this.#channelsByTopic.delete(topic);
      }
    }
    if (others.length < 2) {
      this.#alerts.removeAlert(`duplicate-topic:${topic}`);
    }
    return true;
  }

  #updateTopics() {
    // One topic per active channel
    const topics: Topic[] = Array.from(this.#channelsByTopic.values(), (chanInfo) => ({
      name: chanInfo.channel.topic,
      schemaName: chanInfo.channel.schemaName,
    }));

    // Remove stats entries for removed topics
    const topicsSet = new Set<string>(topics.map((topic) => topic.name));
    for (const topic of this.#topicsStats.keys()) {
      if (!topicsSet.has(topic)) {
        this.#topicsStats.delete(topic);
        this.#topicsStatsChanged = true;
      }
    }

    this.#topics = topics;
    this.#emitState();
  }

  // Potentially performance-sensitive; await can be expensive
  // eslint-disable-next-line @typescript-eslint/promise-function-async
  #emitState = debouncePromise(() => {
    if (!this.#listener || this.#closed) {
      return Promise.resolve();
    }

    if (!this.#topics) {
      this.#emittedId = this.#id;
      return this.#listener({
        name: this.#name,
        presence: this.#presence,
        progress: {},
        capabilities: this.#playerCapabilities,
        profile: undefined,
        playerId: this.#id,
        activeData: undefined,
        alerts: this.#alerts.alerts(),
        urlState: this.#urlState,
      });
    }

    let currentTime = this.#getCurrentTime();
    if (!this.#serverControlsPlayback) {
      const latest = currentTime;
      this.#checkHeap();
      if (this.#clockTime != undefined) {
        this.#history.trim(latest);
      }
      this.#startTime = this.#seekableStart(latest);
      this.#endTime = latest;
      this.#isEndOutdated = false;
      currentTime = this.#historyCursor ?? latest;
      this.#updateHistoryAlerts();
    }

    const messages = this.#parsedMessages.drain();
    const newest = messages.at(-1);
    if (
      newest != undefined &&
      (this.#lastDelivered == undefined ||
        compare(newest.receiveTime, this.#lastDelivered.receiveTime) >= 0)
    ) {
      this.#lastDelivered = newest;
    }
    // Hand out a new Map only when stats changed, so consumers can compare by reference
    if (this.#topicsStatsChanged) {
      this.#topicsStatsChanged = false;
      this.#emittedTopicsStats = new Map(this.#topicsStats);
    }
    this.#emittedId = this.#id;
    return this.#listener({
      name: this.#name,
      presence: this.#presence,
      progress: {},
      capabilities: this.#playerCapabilities,
      profile: this.#profile,
      playerId: this.#id,
      alerts: this.#alerts.alerts(),
      urlState: this.#urlState,

      activeData: {
        messages,
        totalBytesReceived: this.#receivedBytes,
        startTime: this.#startTime ?? currentTime,
        endTime: this.#endTime ?? currentTime,
        currentTime,
        isPlaying: this.#isPlaying,
        speed: this.#speed,
        lastSeekTime: this.#numTimeSeeks,
        topics: this.#topics,
        topicStats: this.#emittedTopicsStats,
        datatypes: this.#datatypes,
        parameters: this.#parameters,
        publishedTopics: this.#publishedTopics,
        subscribedTopics: this.#subscribedTopics,
        services: this.#advertisedServices,
        serviceTypes: this.#serviceTypes,
        liveStats: this.#serverControlsPlayback
          ? undefined
          : {
              connectedAtMs: this.#connectedAtMs,
              historyMessages: this.#history.size(),
              historyBytes: this.#history.sizeBytes(),
              historyLimitBytes: this.#history.maxBytes(),
            },
      },
    });
  });

  public setListener(listener: (arg0: PlayerState) => Promise<void>): void {
    this.#listener = listener;
    this.#emitState();
  }

  public close(): void {
    if (this.#closed) {
      return;
    }
    this.#closed = true;
    clearTimeout(this.#connectionAttemptTimeout);
    clearTimeout(this.#reviewEmitTimer);
    clearInterval(this.#linkCheckInterval);
    this.#stopRecording();
    this.#unsubscribeHistorySettings();
    this.#clearHistory();
    this.#client?.dispose();
    this.#dropConnectionState();
    this.#transport.dispose?.();
    if (this.#openTimeout != undefined) {
      clearTimeout(this.#openTimeout);
      this.#openTimeout = undefined;
    }
    if (this.#getParameterInterval != undefined) {
      clearInterval(this.#getParameterInterval);
      this.#getParameterInterval = undefined;
    }
  }

  public setSubscriptions(subscriptions: SubscribePayload[]): void {
    const newTopics = new Set(subscriptions.map(({ topic }) => topic));
    this.#requestedTopics = newTopics;
    this.#history.setRequestedTopics(newTopics);

    if (!this.#client || this.#closed) {
      // Remember requested subscriptions so we can retry subscribing when
      // the client is available.
      this.#unresolvedSubscriptions = newTopics;
      return;
    }

    for (const topic of newTopics) {
      if (!this.#resolvedSubscriptionsByTopic.has(topic)) {
        this.#unresolvedSubscriptions.add(topic);
      }
    }

    for (const [topic, subId] of this.#resolvedSubscriptionsByTopic) {
      if (!newTopics.has(topic)) {
        this.#client.unsubscribe(subId);
        this.#resolvedSubscriptionsByTopic.delete(topic);
        this.#resolvedSubscriptionsById.delete(subId);
        this.#ignoreLateMessages(subId);

        // Reset the message count for this topic
        if (this.#topicsStats.delete(topic)) {
          this.#topicsStatsChanged = true;
        }
      }
    }

    for (const topic of this.#unresolvedSubscriptions) {
      if (!newTopics.has(topic)) {
        this.#unresolvedSubscriptions.delete(topic);
      }
    }

    this.#processUnresolvedSubscriptions();
  }

  #processUnresolvedSubscriptions() {
    if (!this.#client) {
      return;
    }

    for (const topic of this.#unresolvedSubscriptions) {
      const chanInfo = this.#channelsByTopic.get(topic);
      if (chanInfo) {
        const subId = this.#client.subscribe(chanInfo.channel.id);
        this.#unresolvedSubscriptions.delete(topic);
        this.#resolvedSubscriptionsByTopic.set(topic, subId);
        this.#resolvedSubscriptionsById.set(subId, chanInfo);
      }
    }
  }

  public setPublishers(publishers: AdvertiseOptions[]): void {
    // Filter out duplicates.
    const uniquePublications = _.uniqWith(publishers, _.isEqual);
    this.#requestedPublications = uniquePublications;

    // Save publications and return early if we are not connected or the advertise capability is missing.
    if (
      !this.#client ||
      this.#closed ||
      !this.#playerCapabilities.includes(PLAYER_CAPABILITIES.advertise)
    ) {
      this.#unresolvedPublications = uniquePublications;
      return;
    }

    // Determine new & removed publications.
    const currentPublications = Array.from(this.#publicationsByTopic.values());
    const removedPublications = currentPublications.filter((channel) => {
      return (
        uniquePublications.find(
          ({ topic, schemaName }) => channel.topic === topic && channel.schemaName === schemaName,
        ) == undefined
      );
    });
    const newPublications = uniquePublications.filter(({ topic, schemaName }) => {
      return (
        currentPublications.find(
          (publication) => publication.topic === topic && publication.schemaName === schemaName,
        ) == undefined
      );
    });

    // Unadvertise removed channels.
    for (const channel of removedPublications) {
      this.#unadvertiseChannel(channel);
    }

    // Advertise new channels.
    for (const publication of newPublications) {
      this.#advertiseChannel(publication);
    }

    if (removedPublications.length > 0 || newPublications.length > 0) {
      this.#emitState();
    }
  }

  public setParameter(key: string, value: ParameterValue): void {
    if (!this.#client || this.#serverCapabilities == undefined) {
      // Also while the next connection is still opening: nothing may be sent before serverInfo
      throw new Error(`Attempted to set parameters without a valid Foxglove WebSocket connection`);
    }

    log.debug(`FoxgloveWebSocketPlayer.setParameter(key=${key}, value=${JSON.stringify(value)})`);
    const isByteArray = value instanceof Uint8Array;
    const paramValueToSent = isByteArray ? value.toBase64() : value;
    this.#client.setParameters(
      [
        {
          name: key,
          value: paramValueToSent as Parameter["value"],
          type: isByteArray ? "byte_array" : this.#parameterTypeByName.get(key),
        },
      ],
      randomUUID(),
    );

    // Pre-actively update our parameter map, such that a change is detected if our update failed.
    // A new map: consumers compare it by reference.
    this.#parameters = new Map(this.#parameters).set(key, value);
    this.#emitState();
  }

  public publish({ topic, msg }: PublishPayload): void {
    if (!this.#client) {
      throw new Error(`Attempted to publish without a valid Foxglove WebSocket connection`);
    }

    const clientChannel = this.#publicationsByTopic.get(topic);
    if (!clientChannel) {
      throw new Error(`Tried to publish on topic '${topic}' that has not been advertised before.`);
    }

    if (clientChannel.encoding === "json") {
      // Ensure that typed arrays are encoded as arrays and not objects.
      const replacer = (_key: string, value: unknown) => {
        return ArrayBuffer.isView(value)
          ? Array.from(value as unknown as ArrayLike<unknown>)
          : value;
      };
      const message = textEncoder.encode(JSON.stringify(msg, replacer) ?? "");
      this.#client.sendMessage(clientChannel.id, message);
    } else if (
      ROS_ENCODINGS.includes(clientChannel.encoding) &&
      clientChannel.messageWriter != undefined
    ) {
      const message = clientChannel.messageWriter.writeMessage(msg);
      this.#client.sendMessage(clientChannel.id, message);
    }
  }

  public async callService(serviceName: string, request: unknown): Promise<unknown> {
    if (!this.#client) {
      throw new Error(
        `Attempted to call service ${serviceName} without a valid Foxglove WebSocket connection.`,
      );
    }

    if (request == undefined || typeof request !== "object") {
      throw new Error("FoxgloveWebSocketPlayer#callService request must be an object.");
    }

    const resolvedService = this.#servicesByName.get(serviceName);
    if (!resolvedService) {
      throw new Error(
        `Tried to call service '${serviceName}' that has not been advertised before.`,
      );
    }

    const {
      service,
      parsedResponse,
      requestMessageWriter,
      requestMsgEncoding,
      responseMsgEncoding,
    } = resolvedService;

    const serviceCallRequest: ServiceCallPayload = {
      serviceId: service.id,
      callId: ++this.#nextServiceCallId,
      encoding: requestMsgEncoding,
      // Its own bytes only: a writer may return a view into a larger buffer
      data: requestMessageWriter.writeMessage(request),
    };
    this.#client.sendServiceCallRequest(serviceCallRequest);

    return await new Promise<Record<string, unknown>>((resolve, reject) => {
      this.#serviceResponseCbs.set(serviceCallRequest.callId, {
        resolve: (response: ServiceCallResponse) => {
          if (response.encoding !== responseMsgEncoding) {
            reject(
              new Error(
                `Service '${serviceName}' responded with encoding '${response.encoding}', expected '${responseMsgEncoding}'`,
              ),
            );
            return;
          }
          try {
            const data = parsedResponse.deserialize(response.data);
            resolve(data as Record<string, unknown>);
          } catch (error: unknown) {
            reject(toError(error));
          }
        },
        reject,
      });
    });
  }

  public async fetchAsset(uri: string): Promise<Asset> {
    if (!this.#client) {
      throw new Error(
        `Attempted to fetch assset ${uri} without a valid Foxglove WebSocket connection.`,
      );
    } else if (this.#serverCapabilities?.includes(ServerCapability.assets) !== true) {
      // Also while the next connection is still opening: nothing may be sent before serverInfo
      throw new Error(`Fetching assets (${uri}) is not supported for FoxgloveWebSocketPlayer`);
    }

    let promise = this.#fetchedAssets.get(uri);
    if (promise) {
      return await promise;
    }

    promise = new Promise<Asset>((resolve, reject) => {
      const assetRequestId = ++this.#nextAssetRequestId;
      this.#fetchAssetRequests.set(assetRequestId, (response) => {
        if (response.status === FetchAssetStatus.SUCCESS) {
          const newAsset: Asset = {
            uri,
            data: new Uint8Array(
              response.data.buffer,
              response.data.byteOffset,
              response.data.byteLength,
            ),
          };
          resolve(newAsset);
        } else {
          reject(new Error(`Failed to fetch asset: ${response.error}`));
        }
      });
      this.#client?.fetchAsset(uri, assetRequestId);
    });

    this.#fetchedAssets.set(uri, promise);
    // A failed fetch must not stay cached, so a later call can retry it
    promise.catch(() => {
      if (this.#fetchedAssets.get(uri) === promise) {
        this.#fetchedAssets.delete(uri);
      }
    });
    return await promise;
  }

  public startPlayback(): void {
    this.#isPlaying = true;
    if (this.#serverControlsPlayback) {
      this.#sendPlaybackControl();
      return;
    }
    const cursor = this.#historyCursor;
    if (cursor != undefined && compare(cursor, this.#getCurrentTime()) >= 0) {
      this.#historyCursor = undefined; // at the newest data: live again
    } else {
      this.#scheduleHistoryTick();
    }
    this.#emitState();
  }

  public pausePlayback(): void {
    this.#isPlaying = false;
    if (this.#serverControlsPlayback) {
      this.#sendPlaybackControl();
      return;
    }
    if (this.#historyCursor == undefined) {
      this.#historyCursor = this.#getCurrentTime();
      this.#isEndOutdated = true;
    }
    this.#stopHistoryTick();
    this.#emitState();
  }

  public setPlaybackSpeed(speed: number): void {
    this.#speed = speed;
    if (this.#serverControlsPlayback) {
      this.#sendPlaybackControl();
      return;
    }
    this.#emitState();
  }

  public seekPlayback(time: Time): void {
    const seekTimeNs = toNanoSec(time);
    if (seekTimeNs < 0n) {
      return;
    }
    if (this.#serverControlsPlayback) {
      this.#sendPlaybackControl(seekTimeNs);
      return;
    }
    // While reviewing, the timeline's end is updated once a second (#emitLiveData): a seek to
    // exactly the end panels were shown means the newest data. A later time is meant as it is.
    // Until the pause itself is shown, that end is just when the last live message came: a pause at
    // that message seeks to it.
    const shownEnd = this.#isEndOutdated ? undefined : this.#endTime;
    this.#seekHistory(
      shownEnd != undefined && compare(time, shownEnd) === 0 ? this.#getCurrentTime() : time,
    );
  }

  /**
   * Start of the seekable range: the history in memory, or the oldest data still in the recording
   * of this session when that is older.
   */
  #seekableStart(latest: Time): Time {
    const inMemory = this.#history.startTime(latest);
    const recorded = this.#recorder?.startTime();
    return recorded && isLessThan(recorded, inMemory) ? recorded : inMemory;
  }

  /** The recorder, if `time` is older than the history in memory and it has data from then. */
  #recordingAt(time: Time): LiveRecorder | undefined {
    const recorded = this.#recorder?.startTime();
    return recorded &&
      !isLessThan(time, recorded) &&
      isLessThan(time, this.#history.startTime(this.#getCurrentTime()))
      ? this.#recorder
      : undefined;
  }

  /**
   * Per transform topic, the frames the history knows (in memory or as seeds): a seek into the
   * recording walks back until it found each of them.
   */
  #knownFrames(topics: ReadonlySet<string>): Record<string, string[]> {
    const frames: Record<string, string[]> = {};
    for (const msg of this.#history.backfill(this.#getCurrentTime(), topics)) {
      const keys = seedKeys(msg);
      if (keys !== WHOLE_MESSAGE_KEYS) {
        (frames[msg.topic] ??= []).push(...keys);
      }
    }
    return frames;
  }

  /**
   * Seek to `target`, older than the history in memory: the state comes from the recording, as
   * the latest message per topic (and per transform frame) found by the recorder's backfill.
   */
  #seekRecording(recorder: LiveRecorder, target: Time): void {
    const seek = ++this.#diskSeek;
    this.#numTimeSeeks++;
    this.#parsedMessages.clear();
    this.#diskAhead = undefined;
    this.#historyCursor = target;
    this.#stopHistoryTick();
    this.#emitState();
    const topics = this.#requestedTopics;
    void recorder.backfill(target, [...topics], this.#knownFrames(topics)).then((recorded) => {
      if (seek !== this.#diskSeek) {
        return;
      }
      this.#queueMessages(recorded);
      if (this.#isPlaying) {
        this.#scheduleHistoryTick();
      }
      this.#emitState();
    });
  }

  /**
   * One playback step from `cursor` to `next` while older than the history in memory: hands out
   * what was read ahead from the recording, and reads on while less than a second is left. Waits
   * (doesn't advance) while the read is behind.
   */
  #replayRecording(recorder: LiveRecorder, cursor: Time, next: Time): void {
    let ahead = this.#diskAhead;
    if (!ahead || compare(ahead.from, cursor) !== 0) {
      ahead = { from: cursor, until: cursor, messages: [], loading: false };
      this.#diskAhead = ahead;
    }
    const upTo = isLessThan(next, ahead.until) ? next : ahead.until;
    let taken = 0;
    while (
      taken < ahead.messages.length &&
      !isGreaterThan(ahead.messages[taken]!.receiveTime, upTo)
    ) {
      taken++;
    }
    this.#queueMessages(ahead.messages.splice(0, taken));
    ahead.from = upTo;
    this.#historyCursor = upTo;
    if (!ahead.loading && toNanoSec(ahead.until) - toNanoSec(upTo) < READ_AHEAD_MIN_NS) {
      this.#readAhead(recorder, ahead);
    }
    this.#scheduleHistoryTick();
    this.#emitState();
  }

  /** Reads the next READ_AHEAD_NS of the recording after what `ahead` has. */
  #readAhead(recorder: LiveRecorder, ahead: ReadAhead): void {
    const seek = this.#diskSeek;
    const after = ahead.until;
    const until = fromNanoSec(toNanoSec(after) + READ_AHEAD_NS);
    ahead.loading = true;
    void (async () => {
      for await (const page of recorder.read(fromNanoSec(toNanoSec(after) + 1n), until, [
        ...this.#requestedTopics,
      ])) {
        if (seek !== this.#diskSeek || this.#diskAhead !== ahead) {
          return;
        }
        ahead.messages.push(...page);
      }
      ahead.until = until;
      ahead.loading = false;
    })();
  }

  /** Jump to `time` inside the history, giving panels the state at that time. */
  #seekHistory(time: Time): void {
    const latest = this.#getCurrentTime();
    const start = this.#seekableStart(latest);
    const target = isLessThan(time, start) ? start : isGreaterThan(time, latest) ? latest : time;
    const recorder = this.#recordingAt(target);
    if (recorder) {
      this.#seekRecording(recorder, target);
      return;
    }
    this.#diskSeek++;
    this.#diskAhead = undefined;
    this.#numTimeSeeks++;
    this.#parsedMessages.clear();
    // What panels asked for, not what this connection resolved: after a disconnect (or a node's
    // topic going away) the history still holds those topics' messages
    const topics = this.#requestedTopics;
    const backfill = this.#history.backfill(target, topics);
    // Seeking past what panels have seen (e.g. Live after a pause): also hand them the messages
    // that arrived meanwhile, so accumulating panels (plots, logs) have no gap.
    const delivered = this.#lastDelivered;
    const missed =
      delivered != undefined && compare(delivered.receiveTime, target) <= 0
        ? this.#history.rangeAfter(delivered, target).filter((msg) => topics.has(msg.topic))
        : [];
    if (missed.length === 0) {
      this.#queueMessages(backfill);
    } else {
      // Backfill-only messages were received before every missed one, so with a stable sort
      // messages at the same time keep their arrival order.
      const missedSet = new Set(missed);
      this.#queueMessages(
        [...backfill.filter((msg) => !missedSet.has(msg)), ...missed].sort((a, b) =>
          compare(a.receiveTime, b.receiveTime),
        ),
      );
    }
    this.#historyCursor = target;
    if (this.#isPlaying) {
      this.#scheduleHistoryTick();
    }
    this.#emitState();
  }

  #queueMessages(messages: readonly MessageEvent[]): void {
    for (const msg of messages) {
      this.#parsedMessages.push(msg);
    }
  }

  /**
   * New live data. While reviewing history (paused or replaying) it goes only into the history, so
   * panels have nothing new to show: emit once a second for the timeline's end instead of per message.
   */
  #emitLiveData(): void {
    if (this.#historyCursor == undefined) {
      this.#emitState();
      return;
    }
    this.#reviewEmitTimer ??= setTimeout(() => {
      this.#reviewEmitTimer = undefined;
      this.#emitState();
    }, REVIEW_EMIT_MS);
  }

  #scheduleHistoryTick(): void {
    if (this.#historyTimer != undefined || this.#historyCursor == undefined) {
      return;
    }
    this.#historyTickMs = performance.now();
    this.#historyTimer = setTimeout(this.#historyTick, HISTORY_TICK_MS);
  }

  #stopHistoryTick(): void {
    clearTimeout(this.#historyTimer);
    this.#historyTimer = undefined;
  }

  /** Advance the history cursor by the elapsed time times speed; go live on reaching the newest data. */
  #historyTick = (): void => {
    this.#historyTimer = undefined;
    const cursor = this.#historyCursor;
    if (this.#closed || !this.#isPlaying || cursor == undefined) {
      return;
    }
    const nowMs = performance.now();
    const latest = this.#getCurrentTime();
    const next = fromNanoSec(
      toNanoSec(cursor) + BigInt(Math.round((nowMs - this.#historyTickMs) * 1e6 * this.#speed)),
    );
    const recorder = this.#recordingAt(cursor);
    if (recorder) {
      this.#replayRecording(recorder, cursor, next);
      return;
    }
    if (isLessThan(cursor, this.#history.startTime(latest))) {
      // Played slower than the history expires: continue from the oldest kept data.
      this.#seekHistory(cursor);
      return;
    }
    if (compare(next, latest) >= 0) {
      this.#queueMessages(this.#history.range(cursor, latest));
      this.#historyCursor = undefined;
    } else {
      this.#queueMessages(this.#history.range(cursor, next));
      this.#historyCursor = next;
      this.#scheduleHistoryTick();
    }
    this.#emitState();
  };

  /** The recorder for this connection, started on first use while recording is on. */
  #recordingFor(): LiveRecorder | undefined {
    if (
      !this.#recorder &&
      !this.#recorderUnavailable &&
      liveHistorySettings.getState().diskMiB > 0 &&
      supportsLiveRecording() &&
      typeof Worker !== "undefined"
    ) {
      const onError = (thrown: unknown) => {
        const error = toError(thrown);
        this.#alerts.addAlert(
          "liveRecording:failed",
          error.name === STORAGE_UNAVAILABLE_ERROR
            ? {
                severity: "info",
                message: "This connection isn't recorded",
                tip: "The browser didn't open its storage for this window, which is normal for private windows. The connection and its history in memory are unaffected.",
                error,
              }
            : {
                severity: "warn",
                message: "Recording to browser storage stopped",
                tip: "The connection and its history in memory are unaffected. Free up disk space or lower the recording budget in Settings.",
                error,
              },
        );
        this.#emitState();
      };
      try {
        this.#recorder = new LiveRecorder({
          profile: this.#profile,
          source: { url: this.#url, serverName: this.#serverName },
          onError,
          onBehind: () => {
            this.#alerts.addAlert("liveRecording:behind", {
              severity: "warn",
              message: "Recording to browser storage skipped messages",
              tip: "The data arrives faster than it can be written, so the recording has gaps. The connection and its history in memory are unaffected. Subscribe to fewer or smaller topics for a complete recording.",
            });
            this.#emitState();
          },
          onHeldDeleted: (count) => {
            this.#alerts.addAlert("liveRecording:folderAccess", {
              severity: "warn",
              message: `Deleted ${count} live recording(s) waiting for the recording folder`,
              tip: "Browser storage was full and the recording folder can't be written. Allow access to the folder under Live recordings or in Settings, so finished recordings move there.",
            });
            this.#emitState();
          },
        });
      } catch (error) {
        this.#recorderUnavailable = true;
        onError(error);
      }
    }
    return this.#recorder;
  }

  #stopRecording(): void {
    const recorder = this.#recorder;
    this.#recorder = undefined;
    void recorder?.stop().catch((error: unknown) => {
      log.error("Failed to finish the live recording", error);
    });
  }

  public async keepLiveClip(args: KeepLiveClipArgs): Promise<LiveClipResult> {
    return await this.#clips.keep(args);
  }

  /** Write everything in the live history to an MCAP file. */
  public async exportLiveHistory(writable: IWritable): Promise<void> {
    const messages = this.#history.snapshot();
    // Small messages carry more record and index overhead than payload; zstd removes most of it.
    const { compressZstd } = await loadRewriteChunkDeps();
    const writer = new McapWriter({
      writable,
      compressChunk: zstdIfSmaller(compressZstd),
    });
    await writer.start({
      profile: this.#profile ?? "",
      library: `${APP_CONFIG.productName} live history`,
    });
    const schemaIds = new Map<string, number>();
    const channelIds = new Map<ResolvedChannel, number>();
    let sequence = 0;
    for (const msg of messages) {
      const raw = this.#rawByMessage.get(msg);
      if (!raw) {
        continue;
      }
      let channelId = channelIds.get(raw.channel);
      if (channelId == undefined) {
        const { channel, record } = raw.channel;
        const schemaKey = `${record.schema.encoding}\0${record.schema.name}\0${channel.schema}`;
        let schemaId = schemaIds.get(schemaKey);
        if (schemaId == undefined) {
          schemaId = await writer.registerSchema(record.schema);
          schemaIds.set(schemaKey, schemaId);
        }
        channelId = await writer.registerChannel({
          topic: record.topic,
          messageEncoding: record.messageEncoding,
          schemaId,
          metadata: new Map(),
        });
        channelIds.set(raw.channel, channelId);
      }
      const time = toNanoSec(msg.receiveTime);
      await writer.addMessage({
        channelId,
        sequence: sequence++,
        logTime: time,
        publishTime: time,
        data: raw.data,
      });
    }
    await writer.end();
  }

  /** Give history memory back while the browser heap is nearly full, before the tab crashes. */
  #checkHeap(): void {
    const nowMs = Date.now();
    if (nowMs - this.#lastHeapCheckMs < HEAP_CHECK_MS) {
      return;
    }
    this.#lastHeapCheckMs = nowMs;
    this.#heapLimitBytes = heapLimitBytes(
      readHeapUsage(),
      this.#history.sizeBytes(),
      this.#heapLimitBytes,
    );
    this.#applyHistoryMemoryLimit();
  }

  #applyHistoryMemoryLimit(): void {
    this.#history.setMaxBytes(
      Math.min(liveHistorySettings.getState().maxMiB * MIB, this.#heapLimitBytes ?? Infinity),
    );
  }

  #clearHistory(): void {
    this.#clips.reset();
    this.#history.clear();
    this.#stopHistoryTick();
    this.#historyCursor = undefined;
    this.#lastDelivered = undefined;
    this.#diskSeek++;
    this.#diskAhead = undefined;
    // Its times no longer fit the new history (e.g. the clock was reset)
    void this.#recorder?.forget();
  }

  #setAlert(id: string, alert: PlayerAlert | undefined): void {
    if (alert) {
      this.#alerts.addAlert(id, alert);
    } else {
      this.#alerts.removeAlert(id);
    }
  }

  #updateHistoryAlerts(): void {
    const reviewing = this.#historyCursor != undefined;
    this.#setAlert(
      "liveHistory:no-clock",
      this.#serverPublishesTime
        ? undefined
        : {
            severity: reviewing ? "warn" : "info",
            message: "No server clock: history uses local receive time",
            tip: "The server doesn't publish time, so messages are placed on the timeline by when they arrive here. Publish a clock on the server (e.g. use_sim_time) for exact timing.",
          },
    );
    const clockAgeMs = Date.now() - this.#lastClockWallMs;
    this.#setAlert(
      "liveHistory:stale-clock",
      this.#serverPublishesTime &&
        this.#presence === PlayerPresence.PRESENT &&
        clockAgeMs > CLOCK_STALE_MS
        ? {
            severity: "warn",
            message:
              this.#clockTime == undefined
                ? "Waiting for the server clock"
                : `Server clock stale: no time update for ${Math.floor(clockAgeMs / 1000)} s`,
            tip: "Messages keep arriving but the server's time doesn't advance, so they pile up at one point on the timeline.",
          }
        : undefined,
    );
    const windowSec = Number(this.#history.windowNs()) / 1e9;
    const limitMiB = Math.round(this.#history.maxBytes() / MIB);
    const heapLimited = this.#heapLimitBytes != undefined;
    this.#setAlert(
      "liveHistory:memory-cap",
      // While recording, older data is read from disk: a shorter history in memory loses nothing
      this.#history.capLimited() && this.#recorder?.startTime() == undefined
        ? {
            severity: "warn",
            message: heapLimited
              ? `History shorter than ${windowSec} s: browser memory nearly full, history limited to ${formatLiveHistoryMemory(limitMiB)}`
              : `History shorter than ${windowSec} s: memory limit of ${formatLiveHistoryMemory(limitMiB)} reached`,
            tip: heapLimited
              ? "The browser tab is close to running out of memory, so the history gives memory back. Close other heavy panels or tabs, or shorten the history."
              : "The oldest messages are dropped early. Raise the memory limit in Settings, subscribe to fewer or smaller topics, or shorten the history.",
          }
        : undefined,
    );
    const cursor = this.#historyCursor;
    this.#setAlert(
      "liveHistory:expired",
      cursor != undefined && isLessThan(cursor, this.#startTime ?? cursor)
        ? {
            severity: "warn",
            message: "Paused position is no longer in the history",
            tip: "Panels still show the paused state. Play or seek to continue from the oldest kept data, or press Live.",
          }
        : undefined,
    );
  }

  /**
   * Only with `liveHistory`: the session's history of `topic` as kept in memory, up to the newest
   * message delivered to panels (later ones reach them as live frames, so nothing comes twice).
   * Undefined without it, when the server controls playback (it keeps no history then) or before
   * anything was delivered.
   */
  public getBatchIterator(
    topic: string,
    options?: BatchIteratorOptions,
  ): AsyncIterableIterator<Readonly<IteratorResult>> | undefined {
    const delivered = this.#lastDelivered?.receiveTime;
    if (options?.liveHistory !== true || this.#serverControlsPlayback || !delivered) {
      return undefined;
    }
    const newest = options.includeUndelivered === true ? this.#getCurrentTime() : delivered;
    const end = options.end && isLessThan(options.end, newest) ? options.end : newest;
    // What's older than the history in memory comes from the recording, if there is one
    const inMemory = this.#history.startTime(this.#getCurrentTime());
    const recorded = this.#recorder?.startTime();
    const start = options.start ?? recorded;
    const fromRecording =
      this.#recorder && recorded && start && isLessThan(start, inMemory)
        ? this.#recorder
        : undefined;
    // Taken now: the history keeps changing while the reader consumes it
    const messages = this.#history.messages(topic, fromRecording ? inMemory : options.start, end);
    const read = fromRecording?.read(
      start!,
      fromNanoSec(toNanoSec(isLessThan(end, inMemory) ? end : inMemory) - 1n),
      [topic],
    );
    return (async function* () {
      for await (const page of read ?? []) {
        for (const msgEvent of page) {
          yield { type: "message-event" as const, msgEvent };
        }
      }
      for (const msgEvent of messages) {
        yield { type: "message-event" as const, msgEvent };
      }
    })();
  }

  public getLiveState(topics: ReadonlySet<string>): MessageEvent[] {
    const delivered = this.#lastDelivered;
    if (this.#serverControlsPlayback || !delivered) {
      return [];
    }
    const at = this.#historyCursor ?? delivered.receiveTime;
    // Not delivered yet, though as old as the last delivered message: they come as a live frame
    const pending = new Set(this.#history.rangeAfter(delivered, at));
    return this.#history.backfill(at, topics).filter((msg) => !pending.has(msg));
  }

  // Return the current time
  //
  // For servers which publish a clock, we return that time. If the server disconnects we continue
  // to return the last known time. For servers which do not publish a clock, we use wall time.
  #getCurrentTime(): Time {
    // If the server does not publish the time, then we set the clock time to realtime as long as
    // the server is connected. When the server is not connected, time stops.
    if (!this.#serverPublishesTime && !this.#serverControlsPlayback) {
      this.#clockTime =
        this.#presence === PlayerPresence.PRESENT ? fromMillis(Date.now()) : this.#clockTime;
    }

    return this.#clockTime ?? ZERO_TIME;
  }

  #setupPublishers(): void {
    // This function will be called again once a connection is established
    if (!this.#client || this.#closed) {
      return;
    }

    if (this.#unresolvedPublications.length === 0) {
      return;
    }

    this.#alerts.removeAlerts((id) => id.startsWith("pub:"));

    for (const publication of this.#unresolvedPublications) {
      this.#advertiseChannel(publication);
    }

    this.#unresolvedPublications = [];
    this.#emitState();
  }

  #advertiseChannel(publication: AdvertiseOptions) {
    if (!this.#client) {
      return;
    }

    const encoding = this.#supportedEncodings
      ? this.#supportedEncodings.find((e) => SUPPORTED_PUBLICATION_ENCODINGS.includes(e))
      : FALLBACK_PUBLICATION_ENCODING;

    const { topic, schemaName, options } = publication;

    const encodingAlertId = `pub:encoding:${topic}`;
    const msgdefAlertId = `pub:msgdef:${topic}`;

    if (!encoding) {
      this.#alerts.addAlert(encodingAlertId, {
        severity: "warn",
        message: `Cannot advertise topic '${topic}': Server does not support one of the following encodings for client-side publishing: ${SUPPORTED_PUBLICATION_ENCODINGS}`,
      });
      return;
    }

    let messageWriter: Publication["messageWriter"] = undefined;
    // Sent along so servers that decode client messages can; omitted when unknown
    let schemaInfo: { schema: string; schemaEncoding: string } | undefined;
    if (ROS_ENCODINGS.includes(encoding)) {
      // Try to retrieve the ROS message definition for this topic
      let msgdef: MessageDefinition[];
      try {
        const datatypes =
          (options?.["datatypes"] as MessageDefinitionMap | undefined) ?? this.#datatypes;
        if (!(datatypes instanceof Map)) {
          throw new Error("Datatypes option must be a map");
        }
        msgdef = rosDatatypesToMessageDefinition(datatypes, schemaName);
      } catch (error) {
        log.debug(error);
        this.#alerts.addAlert(msgdefAlertId, {
          severity: "warn",
          message: `Unknown message definition for "${topic}"`,
          tip: `Try subscribing to the topic "${topic}" before publishing to it`,
        });
        return;
      }

      messageWriter =
        encoding === "ros1" ? new Ros1MessageWriter(msgdef) : new Ros2MessageWriter(msgdef);
      schemaInfo = {
        schema: stringifyMessageDefinition(msgdef),
        schemaEncoding: encoding === "ros1" ? "ros1msg" : "ros2msg",
      };
    } else if (encoding === "json") {
      // A server channel with the same schema already carries its JSON schema
      for (const { channel } of this.#channelsById.values()) {
        if (
          channel.schemaName === schemaName &&
          SELF_DESCRIBING_ENCODINGS.has(channel.encoding) &&
          (channel.schemaEncoding ?? "jsonschema") === "jsonschema" &&
          channel.schema !== ""
        ) {
          schemaInfo = { schema: channel.schema, schemaEncoding: "jsonschema" };
          break;
        }
      }
    }

    const clientChannel: ClientChannelWithoutId = { topic, encoding, schemaName, ...schemaInfo };
    const channelId = this.#client.advertise(clientChannel);
    this.#publicationsByTopic.set(topic, {
      id: channelId,
      topic,
      encoding,
      schemaName,
      messageWriter,
    });

    this.#alerts.removeAlert(encodingAlertId);
    this.#alerts.removeAlert(msgdefAlertId);
  }

  #unadvertiseChannel(channel: Publication) {
    if (!this.#client) {
      return;
    }

    this.#client.unadvertise(channel.id);
    this.#publicationsByTopic.delete(channel.topic);
    this.#alerts.removeAlert(`pub:encoding:${channel.topic}`);
    this.#alerts.removeAlert(`pub:msgdef:${channel.topic}`);
  }

  #sendPlaybackControl(seekTimeNs?: bigint): void {
    if (!this.#serverControlsPlayback || !this.#client) {
      return;
    }
    this.#playbackRequestId = randomUUID();
    this.#client.sendPlaybackControlRequest({
      play: this.#isPlaying,
      speed: this.#speed,
      seekTimeNs,
      requestId: this.#playbackRequestId,
    });
    this.#emitState();
  }

  #handlePlaybackState(state: PlaybackState): void {
    // A reply to an earlier request (the server echoes its id) is superseded by the newest one
    if (state.requestId !== "" && state.requestId !== this.#playbackRequestId) {
      return;
    }
    if (state.didSeek) {
      this.#numTimeSeeks++;
      this.#parsedMessages.clear();
    }
    this.#clockTime = fromNanoSec(state.currentTimeNs);
    // Buffering keeps playing once data is there; Ended stops at the end like a recording
    this.#isPlaying =
      state.status === PlaybackStatus.Playing || state.status === PlaybackStatus.Buffering;
    this.#presence =
      state.status === PlaybackStatus.Buffering ? PlayerPresence.BUFFERING : PlayerPresence.PRESENT;
    if (Number.isFinite(state.speed)) {
      this.#speed = state.speed;
    }
    this.#emitState();
  }

  #dropPlaybackCapabilities(): void {
    this.#playerCapabilities = this.#playerCapabilities.filter(
      (cap) =>
        cap !== PLAYER_CAPABILITIES.playbackControl &&
        cap !== PLAYER_CAPABILITIES.setSpeed &&
        cap !== PLAYER_CAPABILITIES.liveHistory,
    );
  }

  /**
   * Forget everything tied to the current socket: channel and subscription ids, advertised
   * publications and in-flight requests. Subscriptions and publications are queued again so they
   * are restored once the next connection advertises its channels.
   */
  #dropConnectionState(): void {
    // Until the next serverInfo, nothing may be sent: the next socket may still be connecting.
    // Playback of the session's history keeps working while disconnected.
    this.#serverCapabilities = undefined;
    this.#playerCapabilities = this.#playerCapabilities.filter(
      (cap) =>
        cap === PLAYER_CAPABILITIES.playbackControl ||
        cap === PLAYER_CAPABILITIES.setSpeed ||
        cap === PLAYER_CAPABILITIES.liveHistory,
    );
    this.#servicesByName.clear();
    this.#channelsById.clear();
    this.#channelsByTopic.clear();
    this.#unsupportedChannels.clear();
    // Subscription ids start over with the next connection's client
    this.#recentlyCanceledSubscriptions.clear();
    for (const topic of this.#resolvedSubscriptionsByTopic.keys()) {
      this.#unresolvedSubscriptions.add(topic);
    }
    this.#resolvedSubscriptionsById.clear();
    this.#resolvedSubscriptionsByTopic.clear();
    this.#publicationsByTopic.clear();
    this.#unresolvedPublications = this.#requestedPublications;
    const error = new Error("Connection closed");
    for (const { reject } of this.#serviceResponseCbs.values()) {
      reject(error);
    }
    this.#serviceResponseCbs.clear();
    this.#failPendingAssetRequests("Connection closed");
  }

  #failPendingAssetRequests(reason: string): void {
    for (const [requestId, callback] of this.#fetchAssetRequests) {
      callback({
        status: FetchAssetStatus.ERROR,
        requestId,
        error: reason,
      });
    }
    this.#fetchAssetRequests.clear();
  }

  #resetSessionState(): void {
    this.#startTime = undefined;
    this.#endTime = undefined;
    this.#clockTime = undefined;
    this.#serverControlsPlayback = false;
    this.#dropPlaybackCapabilities();
    this.#isPlaying = true;
    this.#speed = 1;
    this.#topicsStats = new Map();
    this.#topicsStatsChanged = true;
    this.#parsedMessages.clear();
    this.#receivedBytes = 0;
    this.#clearHistory();
    this.#lastClockWallMs = Date.now();
    this.#alerts.removeAlerts((id) => !isChannelAlert(id));
    this.#parameters = new Map();
    this.#fetchedAssets.clear();
    this.#failPendingAssetRequests("WebSocket connection reset");
    this.#parameterTypeByName.clear();
    this.#messageSizes.clear();
  }

  /**
   * Merge datatypes into #datatypes with at most one copy per call. Consumers compare the map by
   * identity (message paths, user scripts), so it only changes when a type is new.
   */
  #updateDataTypes(datatypesList: Iterable<MessageDefinitionMap>): void {
    let updatedDatatypes: MessageDefinitionMap | undefined = undefined;
    const maybeRos = ["ros1", "ros2"].includes(this.#profile ?? "");
    for (const datatypes of datatypesList) {
      for (const [name, types] of datatypes) {
        const knownTypes = (updatedDatatypes ?? this.#datatypes).get(name);
        if (knownTypes) {
          if (!isMsgDefEqual(types, knownTypes)) {
            this.#alerts.addAlert(`schema-changed-${name}`, {
              message: `Definition of schema '${name}' has changed during the server's runtime`,
              severity: "error",
            });
          }
          continue;
        }
        updatedDatatypes ??= new Map(this.#datatypes);
        updatedDatatypes.set(name, types);

        const fullTypeName = dataTypeToFullName(name);
        if (maybeRos && fullTypeName !== name) {
          updatedDatatypes.set(fullTypeName, {
            ...types,
            name: types.name ? dataTypeToFullName(types.name) : undefined,
          });
        }
      }
    }
    if (updatedDatatypes != undefined) {
      this.#datatypes = updatedDatatypes; // Signal that datatypes changed.
    }
  }
}
