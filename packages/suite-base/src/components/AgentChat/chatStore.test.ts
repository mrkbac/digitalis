// SPDX-License-Identifier: MPL-2.0

import {
  chatFile,
  chatMatches,
  displayTitle,
  groupChats,
  listChats,
  SavedChat,
  saveChat,
  updateChat,
} from "./chatStore";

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
