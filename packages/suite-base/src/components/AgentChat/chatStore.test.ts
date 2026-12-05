// SPDX-License-Identifier: MPL-2.0

import {
  addVersion,
  appendTurn,
  chatFile,
  chatMatches,
  displayTitle,
  groupChats,
  listChats,
  saveChat,
  SavedChat,
  setSummary,
  shownMessages,
  shownTurns,
  showVersion,
  threadFrom,
  Turn,
  updateChat,
  updateLastTurn,
} from "./chatStore";
import { ChatMessage } from "./openrouter";

const ask = (text: string): ChatMessage => ({ role: "user", content: text });
const say = (text: string): ChatMessage => ({ role: "assistant", content: text });
const turn = (q: string, a?: string, cost?: number): Turn => ({
  messages: a == undefined ? [ask(q)] : [ask(q), say(a)],
  ...(cost != undefined && { usage: { tokens: 1, cachedTokens: 0, cost } }),
});
const texts = (messages: ChatMessage[]) => messages.map((m) => m.content);

describe("chat versions", () => {
  it("reads a chat saved before versions as one version per question", () => {
    const thread = threadFrom([ask("a"), say("A"), ask("b"), say("B")], {
      2: { tokens: 5, cachedTokens: 0 },
    });
    expect(shownTurns(thread).map(({ count }) => count)).toEqual([1, 1]);
    const { messages, usage } = shownMessages(thread);
    expect(texts(messages)).toEqual(["a", "A", "b", "B"]);
    expect(usage).toEqual({ 2: { tokens: 5, cachedTokens: 0 } });
    expect(threadFrom([])).toBeUndefined();
  });

  it("keeps the old version when a question is edited, and what came after it", () => {
    let thread = appendTurn(undefined, turn("a", "A", 0.1));
    thread = appendTurn(thread, turn("b", "B", 0.2));
    thread = appendTurn(thread, turn("c", "C", 0.3));
    // Edit "b": a new version with nothing after it yet
    thread = addVersion(thread, 1, turn("b2"));
    thread = updateLastTurn(thread, (last) => ({
      messages: [...last.messages, say("B2")],
      usage: { tokens: 1, cachedTokens: 0, cost: 0.5 },
    }));
    expect(texts(shownMessages(thread).messages)).toEqual(["a", "A", "b2", "B2"]);
    expect(shownTurns(thread).map(({ count, shown }) => [count, shown])).toEqual([
      [1, 0],
      [2, 1],
    ]);
    // Usage follows the version shown, keyed by its question's index
    expect(shownMessages(thread).usage[2]?.cost).toBe(0.5);

    const back = showVersion(thread, 1, 0);
    expect(texts(shownMessages(back).messages)).toEqual(["a", "A", "b", "B", "c", "C"]);
    expect(shownMessages(back).usage[2]?.cost).toBe(0.2);
    expect(shownMessages(back).usage[4]?.cost).toBe(0.3);
    // The thread it came from is unchanged
    expect(texts(shownMessages(thread).messages)).toEqual(["a", "A", "b2", "B2"]);
  });

  it("adds a retry as another version and asks on after the version shown", () => {
    let thread = appendTurn(undefined, turn("a", "A1"));
    thread = addVersion(thread, 0, turn("a", "A2"));
    thread = addVersion(thread, 0, turn("a", "A3"));
    thread = showVersion(thread, 0, 1);
    thread = appendTurn(thread, turn("b", "B"));
    expect(texts(shownMessages(thread).messages)).toEqual(["a", "A2", "b", "B"]);
    expect(texts(shownMessages(showVersion(thread, 0, 2)).messages)).toEqual(["a", "A3"]);
    expect(shownTurns(showVersion(thread, 0, 9))[0]?.shown).toBe(2);
  });
});

function chat(change: Partial<SavedChat> = {}): SavedChat {
  return {
    id: "a",
    title: "What's in this recording?",
    updatedAt: 0,
    messages: [
      { role: "user", content: "What's in this recording?" },
      { role: "assistant", content: null, tool_calls: [] },
      { role: "tool", tool_call_id: "1", content: "secret tool output" },
      { role: "assistant", content: "Two cameras and a lidar." },
    ],
    ...change,
  };
}

describe("summaries", () => {
  const summary = { text: "S", at: 1, tokensBefore: 100, tokensAfter: 10 };

  it("shows the newest summary with the messages it replaces", () => {
    let thread = appendTurn(undefined, turn("a", "A"));
    thread = appendTurn(thread, turn("b", "B"));
    thread = appendTurn(thread, turn("c"));
    expect(shownMessages(thread).summary).toBeUndefined();
    thread = setSummary(thread, 1, summary);
    expect(shownMessages(thread).summary).toEqual({ ...summary, upTo: 4 });
  });

  it("drops a summary when a question it covers is edited, and keeps it for a later one", () => {
    let thread = appendTurn(undefined, turn("a", "A"));
    thread = appendTurn(thread, turn("b", "B"));
    thread = setSummary(thread, 0, summary);
    expect(shownMessages(addVersion(thread, 1, turn("b2"))).summary?.upTo).toBe(2);
    expect(shownMessages(addVersion(thread, 0, turn("a2"))).summary).toBeUndefined();
  });
});

describe("chatMatches", () => {
  it("finds the title and the questions and answers, ignoring case", () => {
    expect(chatMatches(chat(), "")).toBe(true);
    expect(chatMatches(chat(), "RECORDING")).toBe(true);
    expect(chatMatches(chat(), "lidar")).toBe(true);
    expect(chatMatches(chat({ customTitle: "Camera check" }), "camera check")).toBe(true);
    expect(chatMatches(chat(), "radar")).toBe(false);
  });

  it("skips tool results and reads text parts", () => {
    expect(chatMatches(chat(), "secret")).toBe(false);
    const withParts = chat({
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: "Look at this plot" },
            { type: "image_url", image_url: { url: "data:image/png;base64,plot" } },
          ],
        },
      ],
    });
    expect(chatMatches(withParts, "this plot")).toBe(true);
    expect(chatMatches(withParts, "base64")).toBe(false);
  });
});

describe("groupChats", () => {
  // Local time, so the test holds in every time zone.
  const now = new Date(2026, 11, 5, 9, 30);
  const at = (days: number, hour = 12) => new Date(2026, 11, 5 - days, hour).getTime();

  it("puts pinned chats first, then by day, leaving out empty groups", () => {
    const chats = [
      chat({ id: "today", updatedAt: at(0, 0) }),
      chat({ id: "pinned", updatedAt: at(40), pinned: true }),
      chat({ id: "yesterday", updatedAt: at(1, 23) }),
      chat({ id: "week", updatedAt: at(6, 0) }),
      chat({ id: "month", updatedAt: at(7) }),
      chat({ id: "older", updatedAt: at(30, 23) }),
    ];
    expect(
      groupChats(chats, now).map(({ group, chats: list }) => [group, list.map(({ id }) => id)]),
    ).toEqual([
      ["pinned", ["pinned"]],
      ["today", ["today"]],
      ["yesterday", ["yesterday"]],
      ["week", ["week"]],
      ["month", ["month"]],
      ["older", ["older"]],
    ]);
    expect(groupChats([chat({ updatedAt: at(2) })], now).map(({ group }) => group)).toEqual([
      "week",
    ]);
  });
});

describe("chatFile", () => {
  it("is Markdown named after the chat", () => {
    const file = chatFile(chat({ customTitle: "Über die Kameras!" }));
    expect(file.fileName).toBe("über-die-kameras.md");
    expect(file.text).toBe(
      "# Über die Kameras!\n\n**You:** What's in this recording?\n\nTwo cameras and a lidar.\n",
    );
    expect(chatFile(chat({ title: "" })).fileName).toBe("chat.md");
  });
});

describe("the store", () => {
  it("reads chats saved before names and pins, and keeps both when saved again", async () => {
    // A chat as older versions saved it, without the new fields
    await saveChat({ id: "old", title: "Old question", updatedAt: 1, messages: [] });
    const [old] = await listChats();
    expect(displayTitle(old!)).toBe("Old question");
    expect(groupChats([old!])[0]?.group).toBe("older");

    await updateChat("old", { customTitle: "Renamed", pinned: true });
    // The chat view saves without them, as it does for every message
    await saveChat({ id: "old", title: "Old question", updatedAt: 2, messages: [] });
    const [saved] = await listChats();
    expect(saved).toMatchObject({ customTitle: "Renamed", pinned: true, updatedAt: 2 });

    await updateChat("old", { customTitle: undefined, pinned: false });
    expect(displayTitle((await listChats())[0]!)).toBe("Old question");
    expect(await updateChat("missing", { pinned: true })).toBeUndefined();
  });
});
