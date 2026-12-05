// SPDX-License-Identifier: MPL-2.0

import { createKeyValueStore } from "@lichtblick/suite-base/util/idbKeyValueStore";

import { chatMarkdown } from "./ChatMenu";
import { ChatMessage, Usage } from "./openrouter";

/** A conversation kept in this browser, so it can be read again or continued later. */
export type SavedChat = {
  id: string;
  /** The first question, cut short */
  title: string;
  /** A name the user gave the chat, shown instead of the title */
  customTitle?: string;
  /** Kept at the top of the list, and never dropped for the limit */
  pinned?: boolean;
  /** The data source the chat was about, when it had a name */
  source?: string;
  updatedAt: number;
  messages: ChatMessage[];
  /** What each answer used, by the index of the question it answers */
  usage?: Record<number, Usage>;
};

/** Older chats beyond this are dropped, so the store can't grow without bound. */
const MAX_CHATS = 100;

const store = createKeyValueStore("lichtblick-agent-chats", "chats");

/** Newest first */
export async function listChats(): Promise<SavedChat[]> {
  const chats = (await (await store.readwrite()).getAll()) as SavedChat[];
  return chats.sort((a, b) => b.updatedAt - a.updatedAt);
}

/** Saving a chat again keeps what the user set in the list: its name and pin. */
export async function saveChat(chat: SavedChat): Promise<void> {
  const chats = await store.readwrite();
  const old = (await chats.get(chat.id)) as SavedChat | undefined;
  await chats.put({ customTitle: old?.customTitle, pinned: old?.pinned, ...chat }, chat.id);
  // Every message saves the chat: count first, and read the chats only when one has to go, which
  // happens once per new chat past the limit.
  if ((await chats.count()) > MAX_CHATS) {
    const all = (await chats.getAll()) as SavedChat[];
    const oldest = all
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(MAX_CHATS)
      .filter(({ pinned }) => pinned !== true);
    await Promise.all(
      oldest.map(async ({ id }) => {
        await chats.delete(id);
      }),
    );
  }
}

/** Rename or pin a chat. Its time stays, so it keeps its place among the dates. */
export async function updateChat(
  id: string,
  change: Pick<SavedChat, "customTitle" | "pinned">,
): Promise<SavedChat | undefined> {
  const chats = await store.readwrite();
  const chat = (await chats.get(id)) as SavedChat | undefined;
  if (chat == undefined) {
    return undefined;
  }
  const updated = { ...chat, ...change };
  await chats.put(updated, id);
  return updated;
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

/** The name the list shows: the user's own, else the first question */
export function displayTitle(chat: SavedChat): string {
  return chat.customTitle ?? chat.title;
}

/** Whether a chat's name or any question or answer in it contains the search, ignoring case. */
export function chatMatches(chat: SavedChat, search: string): boolean {
  const needle = search.trim().toLocaleLowerCase();
  if (needle === "") {
    return true;
  }
  const texts = [displayTitle(chat)];
  for (const message of chat.messages) {
    if (message.role !== "user" && message.role !== "assistant") {
      continue;
    }
    if (typeof message.content === "string") {
      texts.push(message.content);
    } else if (Array.isArray(message.content)) {
      for (const part of message.content) {
        if (part.type === "text") {
          texts.push(part.text);
        }
      }
    }
  }
  return texts.some((text) => text.toLocaleLowerCase().includes(needle));
}

export type ChatGroup = "pinned" | "today" | "yesterday" | "week" | "month" | "older";

/**
 * Pinned chats first, then the rest by day in local time. Keeps the order given (newest first)
 * and leaves out empty groups.
 */
export function groupChats(
  chats: readonly SavedChat[],
  now: Date = new Date(),
): { group: ChatGroup; chats: SavedChat[] }[] {
  const daysAgo = (days: number) =>
    new Date(now.getFullYear(), now.getMonth(), now.getDate() - days).getTime();
  const starts: [ChatGroup, number][] = [
    ["today", daysAgo(0)],
    ["yesterday", daysAgo(1)],
    ["week", daysAgo(6)],
    ["month", daysAgo(29)],
    ["older", -Infinity],
  ];
  const order: ChatGroup[] = ["pinned", ...starts.map(([group]) => group)];
  const groups = new Map(order.map((group) => [group, [] as SavedChat[]]));
  for (const chat of chats) {
    const group =
      chat.pinned === true ? "pinned" : starts.find(([, start]) => chat.updatedAt >= start)![0];
    groups.get(group)!.push(chat);
  }
  return [...groups]
    .filter(([, list]) => list.length > 0)
    .map(([group, list]) => ({ group, chats: list }));
}

/** The chat as a Markdown file: its name as the heading, then the questions and answers. */
export function chatFile(chat: SavedChat): { text: string; fileName: string } {
  const title = displayTitle(chat) || "Chat";
  const slug =
    title
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60) || "chat";
  return { text: `# ${title}\n\n${chatMarkdown(chat.messages)}\n`, fileName: `${slug}.md` };
}
