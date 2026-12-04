// SPDX-License-Identifier: MPL-2.0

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
};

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
