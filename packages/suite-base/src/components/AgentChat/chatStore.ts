// SPDX-License-Identifier: MPL-2.0

import { pushAll } from "@lichtblick/den/collection";
import { createKeyValueStore } from "@lichtblick/suite-base/util/idbKeyValueStore";

import { ChatMessage, Usage } from "./openrouter";

/** A conversation kept in this browser, so it can be read again or continued later. */
export type SavedChat = {
  id: string;
  /** The first question, cut short */
  title: string;
  /** The data source the chat was about, when it had a name */
  source?: string;
  updatedAt: number;
  messages: ChatMessage[];
  /** What each answer used, by the index of the question it answers */
  usage?: Record<number, Usage>;
  /**
   * Every version of every question, when the chat has them; `messages` and `usage` are the
   * versions shown. Older chats have none: their messages are the only version.
   */
  thread?: Thread;
};

/** A question and the messages answering it, with what they used */
export type Turn = { messages: ChatMessage[]; usage?: Usage };

/**
 * The versions of a question (each edit or retry adds one), which one shows, and what was asked
 * after each.
 */
export type Thread = { versions: { turn: Turn; next?: Thread }[]; shown: number };

/** The turns shown, first to last, with how many versions each has and which one shows */
export function shownTurns(
  thread: Thread | undefined,
): { turn: Turn; count: number; shown: number }[] {
  const turns = [];
  for (let at = thread; at != undefined; at = at.versions[at.shown]?.next) {
    const version = at.versions[at.shown];
    if (version == undefined) {
      break;
    }
    turns.push({ turn: version.turn, count: at.versions.length, shown: at.shown });
  }
  return turns;
}

/** The messages shown, and what each answer used by its question's index */
export function shownMessages(thread: Thread | undefined): {
  messages: ChatMessage[];
  usage: Record<number, Usage>;
} {
  const messages: ChatMessage[] = [];
  const usage: Record<number, Usage> = {};
  for (const { turn } of shownTurns(thread)) {
    if (turn.usage) {
      usage[messages.length] = turn.usage;
    }
    pushAll(messages, turn.messages);
  }
  return { messages, usage };
}

/** A chat saved before versions, as a thread: each question starts a turn. */
export function threadFrom(
  messages: ChatMessage[],
  usage: Record<number, Usage> = {},
): Thread | undefined {
  const starts = messages.flatMap((message, i) =>
    i === 0 || (message.role === "user" && typeof message.content === "string") ? [i] : [],
  );
  let thread: Thread | undefined;
  for (let k = starts.length - 1; k >= 0; k--) {
    const start = starts[k]!;
    const turn: Turn = {
      messages: messages.slice(start, starts[k + 1] ?? messages.length),
      ...(usage[start] && { usage: usage[start] }),
    };
    thread = { versions: [{ turn, ...(thread && { next: thread }) }], shown: 0 };
  }
  return thread;
}

/** `thread` with `change` made to the versions of the shown turn at `depth` */
function atDepth(thread: Thread, depth: number, change: (versions: Thread) => Thread): Thread {
  if (depth === 0) {
    return change(thread);
  }
  const version = thread.versions[thread.shown];
  if (version?.next == undefined) {
    throw new Error(`No turn ${depth} in this chat`);
  }
  const versions = [...thread.versions];
  versions[thread.shown] = { ...version, next: atDepth(version.next, depth - 1, change) };
  return { ...thread, versions };
}

/** A new question after the last one shown */
export function appendTurn(thread: Thread | undefined, turn: Turn): Thread {
  const added: Thread = { versions: [{ turn }], shown: 0 };
  if (thread == undefined) {
    return added;
  }
  return atDepth(thread, shownTurns(thread).length - 1, (last) => {
    const versions = [...last.versions];
    versions[last.shown] = { ...versions[last.shown]!, next: added };
    return { ...last, versions };
  });
}

/** A new version of the question at `depth`, shown instead of the others, which are kept */
export function addVersion(thread: Thread, depth: number, turn: Turn): Thread {
  return atDepth(thread, depth, (versions) => ({
    versions: [...versions.versions, { turn }],
    shown: versions.versions.length,
  }));
}

/** Show another version of the question at `depth` */
export function showVersion(thread: Thread, depth: number, shown: number): Thread {
  return atDepth(thread, depth, (versions) => ({
    ...versions,
    shown: Math.max(0, Math.min(shown, versions.versions.length - 1)),
  }));
}

/** `thread` with the last turn shown changed, as an answer comes in */
export function updateLastTurn(thread: Thread, change: (turn: Turn) => Turn): Thread {
  return atDepth(thread, shownTurns(thread).length - 1, (last) => {
    const versions = [...last.versions];
    const version = versions[last.shown]!;
    versions[last.shown] = { ...version, turn: change(version.turn) };
    return { ...last, versions };
  });
}

/** Older chats beyond this are dropped, so the store can't grow without bound. */
const MAX_CHATS = 100;

const store = createKeyValueStore("lichtblick-agent-chats", "chats");

/** Newest first */
export async function listChats(): Promise<SavedChat[]> {
  const chats = (await (await store.readwrite()).getAll()) as SavedChat[];
  return chats.sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function saveChat(chat: SavedChat): Promise<void> {
  const chats = await store.readwrite();
  await chats.put(chat, chat.id);
  // Every message saves the chat: count first, and read the chats only when one has to go, which
  // happens once per new chat past the limit.
  if ((await chats.count()) > MAX_CHATS) {
    const all = (await chats.getAll()) as SavedChat[];
    const oldest = all.sort((a, b) => b.updatedAt - a.updatedAt).slice(MAX_CHATS);
    await Promise.all(
      oldest.map(async ({ id }) => {
        await chats.delete(id);
      }),
    );
  }
}

export async function deleteChat(id: string): Promise<void> {
  await store.delete(id);
}

/** Chats hold recording data and screenshots: the user can remove them all at once. */
export async function deleteAllChats(): Promise<void> {
  await (await store.readwrite()).clear();
}

/** The first question, as a title for the list */
export function chatTitle(messages: ChatMessage[]): string {
  const first = messages.find((message) => message.role === "user");
  const text = typeof first?.content === "string" ? first.content.trim() : "";
  return text.length > 80 ? `${text.slice(0, 79)}…` : text;
}
