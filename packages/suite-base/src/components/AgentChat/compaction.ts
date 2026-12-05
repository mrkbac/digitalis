// SPDX-License-Identifier: MPL-2.0

import type { ChatMessage } from "./openrouter";

/**
 * A summary of the chat's first messages, which the model gets in their place once the chat no
 * longer fits its context. The chat itself keeps every message.
 */
export type Compaction = {
  /** The model's summary */
  text: string;
  /** How many of the chat's messages it replaces, from the start: always whole questions */
  upTo: number;
};

/** A compaction as the chat keeps and shows it: when, and how much it saved */
export type Summary = Compaction & { at: number; tokensBefore: number; tokensAfter: number };

/** Past this share of the usable context, old tool results go and then older questions are summarized. */
export const COMPACT_AT = 0.7;
/** Tool rounds of the current answer kept whole when older ones go */
export const KEEP_ROUNDS = 3;
/** What an image costs in tokens, roughly; its data URL's length says nothing about that */
const IMAGE_TOKENS = 1500;

/** The tokens a request may fill: the context less room for the answer. */
export function usableContext(limit: number, answerTokens: number): number {
  return limit - Math.min(answerTokens, limit / 4);
}

/**
 * Tokens a request body will take, roughly: JSON runs about 3 characters a token. The caller
 * scales it by what the server measured for the last request, which corrects it for the tokenizer.
 */
export function estimateTokens(body: unknown): number {
  let images = 0;
  const json = JSON.stringify(body, (key, value: unknown) => {
    if (key === "url" && typeof value === "string" && value.startsWith("data:")) {
      images++;
      return "";
    }
    return value;
  });
  return Math.ceil((json?.length ?? 0) / 3) + images * IMAGE_TOKENS;
}

/**
 * Whether a failed request says the conversation is longer than the model's context. Each server
 * words it its own way: OpenRouter and vLLM ("maximum context length is N tokens"), llama.cpp
 * ("exceeds the available context size"), LM Studio ("context length of only N tokens"), OpenAI
 * (context_length_exceeded), Anthropic ("prompt is too long").
 */
export function isContextOverflow(message: string): boolean {
  return /context.?length|context (size|window)|prompt is too long|too many tokens|context_length_exceeded|reduce the length/i.test(
    message,
  );
}

/** The context size a context-overflow error names, when it does */
export function contextLimitIn(message: string): number | undefined {
  const match = /context (?:length|size|window) (?:is|of)(?: only)? ([\d,]+)/i.exec(message);
  const limit = match ? Number(match[1]!.replace(/,/g, "")) : NaN;
  return Number.isFinite(limit) && limit > 0 ? limit : undefined;
}

/**
 * The message from which tool results stay whole: the current answer's `keep` latest tool
 * rounds. Undefined when the answer has no more rounds than that.
 */
export function keepFrom(history: ChatMessage[], keep: number): ChatMessage | undefined {
  const question = history.findLastIndex((m) => m.role === "user" && typeof m.content === "string");
  const rounds = history
    .slice(question + 1)
    .filter((m) => m.role === "assistant" && (m.tool_calls?.length ?? 0) > 0);
  return rounds.length > keep ? rounds[rounds.length - keep] : undefined;
}

/** What the model is asked when the chat is compacted. */
export function summaryRequest(focus?: string): string {
  return `The conversation is getting too long for your context. Write a summary that will replace everything above it, so you can go on without it. Don't call tools.

Keep:
- What the user wants overall, and how they want answers.
- Every finding, with its numbers and units and the topics and fields it came from.
- Every moment as a "[12.3 s](#t=12.3)" link and every panel as a "[title](#panel=id)" link, with what it shows.
- Layout changes made, scripts written and watches set up.
- What is still open, and what the user asked last.

Leave out how you got there: tool calls, failed attempts and raw data. Plain markdown, at most 500 words.${
    focus ? `\n\nThe user asks you to keep in particular: ${focus}` : ""
  }`;
}

/** Questions longer than this are cut in the list sent with a summary */
const QUESTION_CHARS = 300;
/** The newest questions listed with a summary */
const MAX_QUESTIONS = 30;

/**
 * The summary as the model gets it, before the first question it didn't replace. The user's
 * questions go with it word for word: they are short, and a summary can lose what was asked.
 */
export function summaryBlock(compaction: Compaction, history: ChatMessage[]): string {
  const questions = history
    .slice(0, compaction.upTo)
    .flatMap((m) => (m.role === "user" && typeof m.content === "string" ? [m.content.trim()] : []))
    .slice(-MAX_QUESTIONS)
    .map((q) => `- ${q.length > QUESTION_CHARS ? `${q.slice(0, QUESTION_CHARS)}…` : q}`);
  return `[Earlier in this chat, summarized by you when the context filled up. Those messages are no longer in your context: read data again with tools when you need details.]

${compaction.text.trim()}

The user's questions so far, oldest first:
${questions.join("\n")}

[The conversation goes on from here.]`;
}
