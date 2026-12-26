// SPDX-License-Identifier: MPL-2.0

import type * as Foxglove from "@foxglove/extension";
import type { MessageDefinitionField } from "@foxglove/message-definition";
import * as _ from "lodash-es";

import { Immutable } from "@digitalis/suite";
import { MessageEvent } from "@digitalis/suite-base/players/types";
import type { TopicConverterRun } from "@digitalis/suite-base/providers/helpers/extensionSandbox/ExtensionRuntime";
import { Namespace } from "@digitalis/suite-base/types";
import { RosDatatypes } from "@digitalis/suite-base/types/RosDatatypes";

import { ProcessMessages, ScriptRegistration } from "./types";

/**
 * A Foxglove `type: "topic"` message converter registered by an extension. Topic converters are a
 * Foxglove extension API; Digitalis runs them like user scripts (see UserScriptPlayer).
 */
export type InstalledTopicConverter = {
  extensionId: string;
  extensionNamespace?: Namespace;
  converter: Foxglove.RegisterMessageConverterArgsTopic;
  /** Where the converter runs, if not in the app's page */
  sandbox?: string;
  /** Replaces `converter.create` for one that runs outside the app's page */
  createRemotely?: () => TopicConverterRun;
};

const PRIMITIVE_TYPES = new Map<string, string>([
  ["string", "string"],
  ["number", "float64"],
  ["bool", "bool"],
  ["byte", "uint8"],
] satisfies [Foxglove.MessageSchemaField, string][]);

/** Turn a Foxglove MessageSchemaDescription into datatypes so the output topic has a schema. */
export function schemaDescriptionToDatatypes(
  schemaName: string,
  description: Immutable<Foxglove.MessageSchemaDescription>,
): RosDatatypes {
  const datatypes: RosDatatypes = new Map();
  const add = (name: string, desc: Immutable<Foxglove.MessageSchemaDescription>) => {
    const definitions: MessageDefinitionField[] = [];
    for (const [field, value] of Object.entries(desc)) {
      // Extension input: validate the shape instead of trusting the types.
      const isArray = Array.isArray(value);
      const item: unknown = isArray ? (value as readonly unknown[])[0] : value;
      if (typeof item === "string") {
        const type = PRIMITIVE_TYPES.get(item);
        if (type != undefined) {
          definitions.push({ name: field, type, isArray });
        }
      } else if (typeof item === "object" && item != undefined) {
        const nestedName = `${name}.${field}`;
        add(nestedName, item as Immutable<Foxglove.MessageSchemaDescription>);
        definitions.push({ name: field, type: nestedName, isComplex: true, isArray });
      }
    }
    datatypes.set(name, { name, definitions });
  };
  add(schemaName, description);
  return datatypes;
}

/**
 * Whether the converter's input topics and watched variables are lists of names. Extension input:
 * anything else would throw later, outside the converter's error handling.
 */
export function topicConverterNamesValid(
  converter: Immutable<Foxglove.RegisterMessageConverterArgsTopic>,
): boolean {
  const { inputTopics, watchVariables } = converter as {
    inputTopics?: unknown;
    watchVariables?: unknown;
  };
  const isNameList = (value: unknown) =>
    Array.isArray(value) && value.every((item) => typeof item === "string");
  return isNameList(inputTopics) && (watchVariables == undefined || isNameList(watchVariables));
}

/** Output topic of a topic converter; empty when the extension did not give a usable one. */
export function topicConverterOutput(
  converter: Immutable<Foxglove.RegisterMessageConverterArgsTopic>,
): {
  topic: string;
  schemaName: string;
} {
  // Extension input: older converters only set the deprecated `schemaName`.
  const { outputTopic, outputSchemaName, schemaName } = converter as {
    outputTopic?: unknown;
    outputSchemaName?: unknown;
    schemaName?: unknown;
  };
  const name = outputSchemaName ?? schemaName;
  return {
    topic: typeof outputTopic === "string" ? outputTopic : "",
    schemaName: typeof name === "string" ? name : "",
  };
}

/**
 * Build a script registration that runs the converter in this thread. Every message processor
 * gets its own converter instance (converters may keep state), created lazily on the first input
 * and recreated when a watched global variable changes.
 */
export function buildTopicConverterRegistration(
  { extensionId, converter, createRemotely }: Immutable<InstalledTopicConverter>,
  onError: (error: unknown) => void,
): ScriptRegistration {
  const { topic: outputTopic, schemaName } = topicConverterOutput(converter);
  // eslint-disable-next-line @typescript-eslint/no-deprecated
  const description = converter.outputSchemaDescription ?? converter.schemaDescription;
  const inputs = Array.isArray(converter.inputTopics) ? converter.inputTopics : [];
  const watchVariables = converter.watchVariables ?? [];

  const buildMessageProcessor = () => {
    let convert: ReturnType<typeof converter.create> | undefined;
    const remote = createRemotely?.();
    let isCreated = false;
    let createdWith: unknown[] = [];

    const processMessages: ProcessMessages = async (msgEvents, globalVariables) => {
      const outputs: MessageEvent[] = [];
      try {
        const watched = watchVariables.map((name) => globalVariables[name]);
        const isNew = !isCreated || !_.isEqual(watched, createdWith);
        let remoteResults: Awaited<ReturnType<NonNullable<typeof remote>["convert"]>> | undefined;
        if (remote) {
          remoteResults = await remote.convert(msgEvents, globalVariables, { isNew });
        } else if (isNew) {
          convert = converter.create(globalVariables);
        }
        isCreated = true;
        createdWith = watched;
        for (const [index, msgEvent] of msgEvents.entries()) {
          const result = remoteResults
            ? (remoteResults.results[index] as ReturnType<NonNullable<typeof convert>>)
            : convert?.(msgEvent);
          if (result == undefined) {
            continue;
          }
          for (const message of Array.isArray(result) ? result : [result]) {
            outputs.push({
              topic: outputTopic,
              schemaName,
              receiveTime: msgEvent.receiveTime,
              publishTime: msgEvent.publishTime,
              timeShiftSec: msgEvent.timeShiftSec,
              message,
              sizeInBytes: msgEvent.sizeInBytes,
            });
          }
        }
        if (remoteResults?.error) {
          throw remoteResults.error;
        }
      } catch (err: unknown) {
        onError(err);
      }
      return outputs;
    };

    return {
      processMessages,
      terminate: () => {
        convert = undefined;
        isCreated = false;
        remote?.end();
      },
    };
  };

  const processor = buildMessageProcessor();
  return {
    scriptId: `topic-converter:${extensionId}:${outputTopic}`,
    // Topic converters are not user scripts; only the fields UserScriptPlayer reads are meaningful.
    scriptData: {
      name: outputTopic,
      sourceCode: "",
      transpiledCode: "",
      projectCode: undefined,
      diagnostics: [],
      inputTopics: inputs,
      outputTopic,
      outputDatatype: schemaName,
      datatypes: description ? schemaDescriptionToDatatypes(schemaName, description) : new Map(),
      rosLib: "",
      typesLib: "",
      globalVariables: watchVariables,
    },
    inputs,
    output: { name: outputTopic, schemaName },
    processMessages: processor.processMessages,
    buildMessageProcessor,
    terminate: processor.terminate,
  };
}
