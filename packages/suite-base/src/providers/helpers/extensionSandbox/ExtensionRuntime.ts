// SPDX-License-Identifier: MPL-2.0

import { promiseTimeout } from "@digitalis/den/async";
import type {
  CameraInfo,
  Immutable,
  MessageConverterAlert,
  MessageEvent,
  SettingsTreeAction,
  SettingsTreeNode,
  TopicAliasFunction,
} from "@digitalis/suite";
import type { GlobalVariables } from "@digitalis/suite-base/hooks/useGlobalVariables";
import { randomUUID } from "@digitalis/suite-base/util/randomUUID";

import {
  createExtensionFrame,
  ExtensionFrame,
  FrameMessage,
  Registrations,
} from "./extensionFrame";
import { FrameError, toFrameError } from "./frameError";
import { runningSandboxes } from "./runningSandboxes";
import type { SampledCameraModel } from "./sampledCameraModel";

export type ConversionResult = {
  /** Undefined when the converter skipped the message */
  message?: unknown;
  error?: FrameError;
  alerts: { alert: MessageConverterAlert; alertId?: string }[];
};

type Conversion = {
  index: number;
  event: Immutable<MessageEvent>;
  variables: Readonly<GlobalVariables> | undefined;
  promise: Promise<ConversionResult>;
  settle: (result: ConversionResult) => void;
};

/** One run of a topic converter, which may keep state between messages */
export type TopicConverterRun = {
  /** @returns what the converter returned for each event, up to the one that failed if any */
  convert: (
    events: Immutable<MessageEvent[]>,
    variables: Immutable<GlobalVariables>,
    options: { isNew: boolean },
  ) => Promise<{ results: unknown[]; error?: Error }>;
  end: () => void;
};

export type ConverterSettingsResult = { config: unknown; node: SettingsTreeNode };

/** Every recording needs its aliases before the first message shows: don't wait for a stuck one */
const ALIAS_TIMEOUT_MS = 2000;

/** The app waits for every extension to activate: a stuck one must not hold up the others */
const ACTIVATION_TIMEOUT_MS = 20_000;

const MAX_CONVERSIONS_PER_BATCH = 200;
const MAX_SETTINGS_NODES = 500;

/**
 * Runs an extension's functions that the app calls: message converters, topic converters, topic
 * aliases and camera models. They stay in one hidden frame per extension; each method here asks the
 * frame and resolves with its answer.
 */
export class ExtensionRuntime {
  readonly #frame: ExtensionFrame;
  readonly #pending = new Map<
    number,
    { resolve: (value: unknown) => void; reject: (error: Error) => void }
  >();
  #nextId = 1;
  #failure: Error | undefined;

  #conversions: Conversion[] = [];
  /** Conversions of the batch being collected, by message: several panels often want the same one */
  #conversionsByMessage = new Map<unknown, Conversion[]>();
  readonly #flushChannel = new MessageChannel();

  /** Settings nodes by converter and config, oldest first */
  readonly #settingsNodes = new Map<string, SettingsTreeNode>();
  readonly #lastSettingsNode = new Map<string, SettingsTreeNode>();
  readonly #requestedSettings = new Set<string>();

  /** See runningSandboxes */
  public readonly id = randomUUID();
  public readonly registrations: Registrations;
  public readonly activationError: Error | undefined;

  private constructor(
    frame: ExtensionFrame,
    registrations: Registrations,
    activationError: Error | undefined,
  ) {
    this.#frame = frame;
    this.registrations = registrations;
    this.activationError = activationError;
    this.#flushChannel.port1.onmessage = () => {
      this.#flushConversions();
    };
    runningSandboxes.set(this.id, this);
  }

  /** Run the extension in a hidden frame. Resolves when it has activated, rejects if it never does. */
  public static async create(extensionId: string, source: string): Promise<ExtensionRuntime> {
    const container = document.createElement("div");
    container.style.display = "none";
    document.body.appendChild(container);
    return await new Promise<ExtensionRuntime>((resolve, reject) => {
      let runtime: ExtensionRuntime | undefined;
      const timer = setTimeout(() => {
        frame.dispose();
        container.remove();
        reject(new Error("The extension took too long to start"));
      }, ACTIVATION_TIMEOUT_MS);
      const frame = createExtensionFrame({
        parent: container,
        extensionId,
        source,
        onActivated: (registrations, error) => {
          clearTimeout(timer);
          runtime = new ExtensionRuntime(frame, registrations, error);
          resolve(runtime);
        },
        onMessage: (message) => {
          runtime?.onMessage(message);
        },
        onFailed: (error) => {
          clearTimeout(timer);
          runtime?.fail(error);
          container.remove();
          reject(error);
        },
      });
    });
  }

  public onMessage(message: FrameMessage): void {
    if (message.type !== "result") {
      return;
    }
    const request = this.#pending.get(message.id);
    this.#pending.delete(message.id);
    if (message.error) {
      request?.reject(toFrameError(message.error));
    } else {
      request?.resolve(message.value);
    }
  }

  public fail(error: Error): void {
    this.#failure = error;
    for (const { reject } of this.#pending.values()) {
      reject(error);
    }
    this.#pending.clear();
  }

  public dispose(): void {
    runningSandboxes.delete(this.id);
    this.#flushConversions();
    this.fail(new Error("The extension was removed"));
    this.#flushChannel.port1.close();
    const container = this.#frame.iframe.parentElement;
    this.#frame.dispose();
    container?.remove();
  }

  async #invoke(method: string, args: Record<string, unknown>): Promise<unknown> {
    if (this.#failure) {
      throw this.#failure;
    }
    return await new Promise((resolve, reject) => {
      const id = this.#nextId++;
      this.#pending.set(id, { resolve, reject });
      this.#frame.post({ type: "invoke", id, method, args });
    });
  }

  /**
   * Convert a message with the extension's converter `index`. Calls made in one go are sent
   * together, and the same conversion asked for by several panels runs once.
   */
  public async convert(
    index: number,
    event: Immutable<MessageEvent>,
    variables: Readonly<GlobalVariables> | undefined,
  ): Promise<ConversionResult> {
    const sameMessage = this.#conversionsByMessage.get(event.message) ?? [];
    const existing = sameMessage.find(
      (other) =>
        other.index === index &&
        other.event.topic === event.topic &&
        other.event.receiveTime === event.receiveTime &&
        other.event.topicConfig === event.topicConfig &&
        isSameVariables(other.variables, variables),
    );
    if (existing) {
      return await existing.promise;
    }
    let settle!: Conversion["settle"];
    const promise = new Promise<ConversionResult>((resolve) => {
      settle = resolve;
    });
    const conversion: Conversion = { index, event, variables, promise, settle };
    sameMessage.push(conversion);
    this.#conversionsByMessage.set(event.message, sameMessage);
    if (this.#conversions.push(conversion) >= MAX_CONVERSIONS_PER_BATCH) {
      this.#flushConversions();
    } else if (this.#conversions.length === 1) {
      // After the current task: by then all panels that render this frame have asked
      this.#flushChannel.port2.postMessage(undefined);
    }
    return await promise;
  }

  #flushConversions(): void {
    const conversions = this.#conversions;
    if (conversions.length === 0) {
      return;
    }
    this.#conversions = [];
    this.#conversionsByMessage = new Map();
    const items = conversions.map(({ index, event, variables }) => ({ index, event, variables }));
    this.#invoke("convert", { items }).then(
      (results) => {
        for (const [i, result] of (results as ConversionResult[]).entries()) {
          conversions[i]!.settle(result);
        }
      },
      (error: unknown) => {
        for (const { settle } of conversions) {
          settle({ error: error as Error as FrameError, alerts: [] });
        }
      },
    );
  }

  /**
   * The settings node a converter shows for a topic's config. The settings sidebar builds its tree
   * synchronously, so this returns what is known, and calls `onLoaded` once the frame answered.
   */
  public settingsNode(
    index: number,
    panel: string,
    config: unknown,
    onLoaded: () => void,
  ): SettingsTreeNode {
    const converterKey = `${index}\n${panel}`;
    const key = `${converterKey}\n${JSON.stringify(config) ?? ""}`;
    const node = this.#settingsNodes.get(key);
    if (node) {
      return node;
    }
    if (!this.#requestedSettings.has(key)) {
      this.#requestedSettings.add(key);
      this.#invoke("converterSettings", { index, panel, config })
        .then((value) => {
          this.#rememberSettingsNode(converterKey, config, value as SettingsTreeNode);
          onLoaded();
        })
        // The converter has no settings to show
        .catch(() => {})
        .finally(() => this.#requestedSettings.delete(key));
    }
    return this.#lastSettingsNode.get(converterKey) ?? {};
  }

  #rememberSettingsNode(converterKey: string, config: unknown, node: SettingsTreeNode): void {
    this.#settingsNodes.set(`${converterKey}\n${JSON.stringify(config) ?? ""}`, node);
    this.#lastSettingsNode.set(converterKey, node);
    for (const oldest of this.#settingsNodes.keys()) {
      if (this.#settingsNodes.size <= MAX_SETTINGS_NODES) {
        break;
      }
      this.#settingsNodes.delete(oldest);
    }
  }

  /** Run a converter's settings handler. @returns the topic's new config */
  public async settingsAction(
    index: number,
    panel: string,
    action: SettingsTreeAction,
    config: unknown,
  ): Promise<unknown> {
    const result = (await this.#invoke("converterSettingsAction", {
      index,
      panel,
      action,
      config,
    })) as ConverterSettingsResult;
    this.#rememberSettingsNode(`${index}\n${panel}`, result.config, result.node);
    return result.config;
  }

  public async aliases(
    index: number,
    args: Parameters<TopicAliasFunction>[0],
  ): Promise<ReturnType<TopicAliasFunction>> {
    return (await promiseTimeout(
      this.#invoke("aliases", { index, args }),
      ALIAS_TIMEOUT_MS,
    )) as ReturnType<TopicAliasFunction>;
  }

  public createTopicConverter(index: number): TopicConverterRun {
    const instance = this.#nextId++;
    return {
      convert: async (events, variables, { isNew }) => {
        const { results, error } = (await this.#invoke("convertTopic", {
          ...{ index, instance, isNew, events, variables },
        })) as { results: unknown[]; error?: FrameError };
        return { results, error: error && toFrameError(error) };
      },
      end: () => {
        this.#invoke("endTopicConverter", { instance }).catch(() => {});
      },
    };
  }

  public async cameraModel(name: string, cameraInfo: CameraInfo): Promise<SampledCameraModel> {
    return (await this.#invoke("cameraModel", { name, cameraInfo })) as SampledCameraModel;
  }
}

function isSameVariables(
  a: Readonly<GlobalVariables> | undefined,
  b: Readonly<GlobalVariables> | undefined,
): boolean {
  if (a === b || !a || !b) {
    return a === b;
  }
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((key) => a[key] === b[key]);
}
