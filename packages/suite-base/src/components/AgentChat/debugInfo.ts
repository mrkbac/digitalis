// SPDX-License-Identifier: MPL-2.0

import { ChatMessage } from "./openrouter";

/**
 * The chat as JSON for a bug report: every tool call with its input and result, the model and
 * the last error. Screenshots and clips become placeholders, so it pastes anywhere.
 */
export function debugInfo(args: {
  /** Never the server's URL or key: this gets pasted into bug reports. */
  server: "openrouter" | "custom";
  model: string | undefined;
  zdrOnly: boolean;
  error: string | undefined;
  history: readonly ChatMessage[];
}): string {
  const history = args.history.map((message) =>
    message.role === "user" && Array.isArray(message.content)
      ? {
          ...message,
          content: message.content.map((part) =>
            part.type === "image_url"
              ? { type: "text", text: "[screenshot]" }
              : part.type === "video"
                ? { type: "text", text: "[clip]" }
                : part,
          ),
        }
      : message,
  );
  // Errors from the user's own servers name their host and the name the user gave them.
  const error =
    args.server === "custom" && args.error != undefined
      ? "[hidden: error from a custom server]"
      : args.error;
  const rounds = args.history.filter(
    (message) => message.role === "assistant" && message.tool_calls != undefined,
  ).length;
  return JSON.stringify({ ...args, error, rounds, history }, undefined, 2) ?? "";
}
