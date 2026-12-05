// SPDX-License-Identifier: MPL-2.0

import { MessagePipelineContext } from "@lichtblick/suite-base/components/MessagePipeline";

import { alertUser } from "./agentStatus";
import { AgentTool, numberArg, optionalString, stringArg } from "./tools";
import {
  addWatch,
  cancelWatch,
  Compare,
  COMPARE_OPS,
  DEFAULT_COOLDOWN_S,
  describeWatch,
  MAX_WAKES,
  MIN_COOLDOWN_S,
  updateWatch,
  useWatches,
  WAKE_WINDOW_MS,
} from "./watch";

function compareArg(input: Record<string, unknown>): Compare | undefined {
  const op = optionalString(input, "op");
  if (op == undefined) {
    return undefined;
  }
  if (!(COMPARE_OPS as readonly string[]).includes(op)) {
    throw new Error(`op must be one of ${COMPARE_OPS.join(" ")}`);
  }
  const { value } = input;
  if (typeof value !== "number" && typeof value !== "string" && typeof value !== "boolean") {
    throw new Error("value must be a number, string or boolean when op is set");
  }
  return { op: op as Compare["op"], value };
}

function idArg(input: Record<string, unknown>): number {
  const id = numberArg(input, "id");
  if (id == undefined) {
    throw new Error("id must be a number");
  }
  return id;
}

/** Tools to watch incoming data and wake the agent when a condition comes true, and to alert. */
export function createWatchTools(
  getPipeline: () => MessagePipelineContext,
  /** Whether the user turned on browser notifications for the agent */
  getNotify: () => boolean,
): AgentTool[] {
  const add: AgentTool = {
    name: "watch_add",
    description: [
      "Watch incoming data (live, or a recording as it plays) and get woken up when a condition comes true:",
      "you then get a new message naming the watch, the time and the matching value, and can use every tool (screenshot, clip, set_playing, alert_user).",
      "`path` is a message path: a bare topic fires on any message,",
      'a filter fires when it matches ("/topic{field>2}", "/topic.items[:]{level==2}"),',
      'and `op` + `value` compare the path\'s values ("/topic.field" with op ">" and value 2).',
      'Pick `repeat`: false fires once and ends ("tell me when…"); true keeps watching ("every time…").',
      `A repeating watch wakes you at most once per cooldown_s (default ${DEFAULT_COOLDOWN_S}, min ${MIN_COOLDOWN_S});`,
      "matches meanwhile, or while you are busy, are counted and summarized in the next wake.",
      `Wakes are limited to ${MAX_WAKES} per ${WAKE_WINDOW_MS / 60_000} minutes across all watches. Only messages after now count.`,
      "On a recording, to find when a condition was true, use get_messages or run_analysis instead.",
    ].join(" "),
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string" },
        op: { type: "string", enum: [...COMPARE_OPS] },
        value: { type: ["number", "string", "boolean"] },
        repeat: { type: "boolean" },
        cooldown_s: { type: "number" },
        instruction: {
          type: "string",
          description:
            "What to do when it fires, in your own words, e.g. 'tell the user the speed'",
        },
      },
      required: ["path", "repeat", "instruction"],
      additionalProperties: false,
    },
    run: async (input) => {
      const path = stringArg(input, "path");
      // Without a source there's no time to start from, and the message replayed on subscribe
      // would fire the watch at once.
      const now = getPipeline().playerState.activeData?.currentTime;
      if (now == undefined) {
        throw new Error("No data source is open");
      }
      const watch = addWatch({
        path,
        compare: compareArg(input),
        repeat: input.repeat === true,
        cooldownS: numberArg(input, "cooldown_s") ?? DEFAULT_COOLDOWN_S,
        instruction: stringArg(input, "instruction"),
        after: now,
      });
      const known = getPipeline().sortedTopics.some(
        (topic) => topic.name === watch.parsed.topicName,
      );
      return [
        `Watch #${watch.id} set: ${describeWatch(watch)}, ${watch.repeat ? `repeating, cooldown ${watch.cooldownS} s` : "once"}.`,
        known ? "" : `Note: ${watch.parsed.topicName} isn't a topic now; it fires if one appears.`,
        "The user sees it above the input and can cancel it. Tell them briefly what you'll watch for.",
      ]
        .filter(Boolean)
        .join(" ");
    },
  };

  const list: AgentTool = {
    name: "watch_list",
    description: "The watches set up with watch_add, with their matches and wakes so far.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    run: async () => {
      const { watches } = useWatches.getState();
      if (watches.length === 0) {
        return "No watches.";
      }
      return watches
        .map(
          (watch) =>
            `#${watch.id} ${describeWatch(watch)} | ${watch.repeat ? `repeat, cooldown ${watch.cooldownS} s` : "once"} | woke ${watch.fired}x | ${watch.pending?.count ?? 0} matches not told yet | instruction: ${watch.instruction}`,
        )
        .join("\n");
    },
  };

  const update: AgentTool = {
    name: "watch_update",
    description:
      "Change a watch's cooldown_s (how often a repeating watch may wake you) or switch repeat.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "number" },
        cooldown_s: { type: "number" },
        repeat: { type: "boolean" },
      },
      required: ["id"],
      additionalProperties: false,
    },
    run: async (input) => {
      const watch = updateWatch(idArg(input), {
        cooldownS: numberArg(input, "cooldown_s"),
        repeat: typeof input.repeat === "boolean" ? input.repeat : undefined,
      });
      return `Watch #${watch.id}: ${watch.repeat ? `repeating, cooldown ${watch.cooldownS} s` : "once"}.`;
    },
  };

  const cancel: AgentTool = {
    name: "watch_cancel",
    description: "Stop a watch.",
    inputSchema: {
      type: "object",
      properties: { id: { type: "number" } },
      required: ["id"],
      additionalProperties: false,
    },
    run: async (input) => {
      const id = idArg(input);
      return cancelWatch(id) ? `Watch #${id} cancelled.` : `No watch #${id}.`;
    },
  };

  const alert: AgentTool = {
    name: "alert_user",
    description:
      "Get the user's attention for something that needs it now (a watch fired on a problem): a browser notification when they're elsewhere, and the Agent tab marked. Your answer text still says the details. Don't use it for routine answers.",
    inputSchema: {
      type: "object",
      properties: { title: { type: "string" }, message: { type: "string" } },
      required: ["title", "message"],
      additionalProperties: false,
    },
    run: async (input) => {
      alertUser({
        title: stringArg(input, "title"),
        body: stringArg(input, "message"),
        notify: getNotify(),
      });
      return "The user was alerted.";
    },
  };

  return [add, list, update, cancel, alert];
}
