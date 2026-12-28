/** @vitest-environment jsdom */
// SPDX-License-Identifier: MPL-2.0

import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";

import { SavedChats } from "./SavedChats";
import * as chatStore from "./chatStore";

const chat = {
  id: "1",
  title: "Why did it stop?",
  updatedAt: 0,
} as chatStore.SavedChat;

describe("SavedChats", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("renames a chat from its menu", async () => {
    vi.spyOn(chatStore, "listChats").mockResolvedValue([chat]);
    const updateChat = vi
      .spyOn(chatStore, "updateChat")
      .mockImplementation(async (_id, change) => ({ ...chat, ...change }));
    render(<SavedChats currentId={undefined} onOpen={vi.fn()} onDeleted={vi.fn()} />);

    // When Rename is picked in the chat's menu
    const more = await screen.findByRole("button", { name: "Chat actions" });
    act(() => {
      more.focus();
    });
    fireEvent.click(more);
    fireEvent.click(screen.getByRole("menuitem", { name: "Rename" }));

    // Then the name can be edited, also once the menu is gone
    await waitFor(() => {
      expect(screen.queryByRole("menu")).toBeNull();
    });
    const field = await screen.findByDisplayValue(chat.title);
    expect(document.activeElement).toBe(field);
    expect(updateChat).not.toHaveBeenCalled();

    // And Enter saves it
    fireEvent.change(field, { target: { value: "Emergency stop" } });
    fireEvent.keyDown(field, { key: "Enter" });
    await screen.findByText("Emergency stop");
    expect(updateChat).toHaveBeenCalledExactlyOnceWith("1", { customTitle: "Emergency stop" });
  });
});
