/** @jest-environment jsdom */
// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import "@testing-library/jest-dom";
import { act, fireEvent, render, screen } from "@testing-library/react";
import type { Editor } from "@tiptap/core";

import MockMessagePipelineProvider from "@digitalis/suite-base/components/MessagePipeline/MockMessagePipelineProvider";
import ThemeProvider from "@digitalis/suite-base/theme/ThemeProvider";

import { Notes, SAVE_DEBOUNCE_MS } from "./Notes";
import { NotesConfig } from "./types";

vi.mock("@digitalis/suite-base/components/PanelToolbar", () => ({
  default: () => <div />,
}));
vi.mock("./useNotesSettings", () => ({ useNotesSettings: vi.fn() }));
vi.mock("@digitalis/suite-base/hooks/useAppTimeFormat", () => ({
  useAppTimeFormat: () => ({ formatTime: () => "clock time" }),
}));

type Playback = Omit<React.ComponentProps<typeof MockMessagePipelineProvider>, "children">;

function setup(
  config: NotesConfig = { markdown: "" },
  playback: Playback = { noActiveData: true },
) {
  const saveConfig = vi.fn();
  const view = (next: NotesConfig) => (
    <ThemeProvider isDark={false}>
      <MockMessagePipelineProvider {...playback}>
        <Notes config={next} saveConfig={saveConfig} />
      </MockMessagePipelineProvider>
    </ThemeProvider>
  );
  const result = render(view(config));
  return {
    ...result,
    saveConfig,
    update: (next: NotesConfig) => {
      result.rerender(view(next));
    },
  };
}

function textbox(): HTMLElement {
  return screen.getByRole("textbox");
}

/** Tiptap puts its editor on the editable element. */
function editor(): Editor {
  return (textbox() as HTMLElement & { editor: Editor }).editor;
}

/** Replaces the whole note the way a user edit does (fires onUpdate). */
function type(markdown: string) {
  act(() => {
    editor().commands.setContent(markdown, {
      contentType: "markdown",
      emitUpdate: true,
    });
  });
}

function flushTimers() {
  act(() => {
    vi.advanceTimersByTime(SAVE_DEBOUNCE_MS);
  });
}

describe("Notes", () => {
  beforeAll(() => {
    // jsdom has no layout; ProseMirror measures ranges to scroll the selection into view.
    Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
    Range.prototype.getBoundingClientRect = () => new DOMRect();
    Element.prototype.scrollIntoView = () => {};
  });
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("is immediately editable, including an empty note", () => {
    setup();
    expect(textbox()).toHaveAttribute("contenteditable", "true");
    expect(textbox().querySelector("[data-placeholder]")).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("renders Markdown as formatted text without saving it again", () => {
    const { saveConfig } = setup({ markdown: "# Hello\n\n- [x] done\n- [ ] todo" });
    expect(screen.getByRole("heading", { level: 1, name: "Hello" })).toBeInTheDocument();
    const boxes = screen.getAllByRole<HTMLInputElement>("checkbox");
    expect(boxes.map((box) => box.checked)).toEqual([true, false]);
    flushTimers();
    expect(saveConfig).not.toHaveBeenCalled();
  });

  it("debounces saves while typing", () => {
    const { saveConfig } = setup();
    type("a");
    type("ab");
    expect(saveConfig).not.toHaveBeenCalled();
    flushTimers();
    expect(saveConfig).toHaveBeenCalledTimes(1);
    expect(saveConfig).toHaveBeenCalledWith({ markdown: "ab" });
  });

  it("keeps common Markdown intact through an edit", () => {
    const text = [
      "# Title",
      "",
      "Some **bold**, *italic*, `code` and [a link](https://example.com).",
      "",
      "- [x] done",
      "- [ ] todo",
      "",
      "1. first",
      "2. second",
    ].join("\n");
    const { saveConfig } = setup({ markdown: text });
    act(() => {
      editor().chain().focus("end").insertContent(" more").run();
    });
    flushTimers();
    expect(saveConfig).toHaveBeenCalledWith({ markdown: `${text} more` });
  });

  it("keeps images through an edit", () => {
    const text = "Before\n\n![plot](https://example.com/plot.png)\n\nAfter";
    const { saveConfig } = setup({ markdown: text });
    act(() => {
      editor().chain().focus("end").insertContent(" more").run();
    });
    flushTimers();
    expect(saveConfig).toHaveBeenCalledWith({ markdown: `${text} more` });
  });

  it("keeps text that looks like a block as text through a save and reload", () => {
    const text = ["\\# not a heading", "\\---", "1\\. not a list", "\\- not a bullet"].join("\n\n");
    const { saveConfig, unmount } = setup({ markdown: text });
    act(() => {
      editor().chain().focus("end").insertContent(" more").run();
    });
    flushTimers();
    expect(saveConfig).toHaveBeenCalledWith({ markdown: `${text} more` });
    unmount();
    // Reloading the saved note gives the same paragraphs, not blocks.
    setup({ markdown: `${text} more` });
    expect(textbox().querySelectorAll("p")).toHaveLength(4);
    expect(textbox().querySelector("h1, hr, ol, ul, blockquote")).toBeNull();
  });

  it("still saves real headings and rules as blocks", () => {
    const text = "# Title\n\n---\n\nText";
    const { saveConfig } = setup({ markdown: text });
    act(() => {
      editor().chain().focus("end").insertContent(" more").run();
    });
    flushTimers();
    expect(saveConfig).toHaveBeenCalledWith({ markdown: `${text} more` });
  });

  it("does not save when focusing a note adds the trailing paragraph", () => {
    const { saveConfig } = setup({ markdown: "# Title\n" });
    act(() => {
      editor().commands.focus("end");
    });
    flushTimers();
    expect(saveConfig).not.toHaveBeenCalled();
  });

  it("starts a new undo history when the note is replaced externally", () => {
    const { saveConfig, update } = setup({ markdown: "old" });
    act(() => {
      editor().chain().focus("end").insertContent(" edit").run();
    });
    flushTimers();
    update({ markdown: "external" });
    act(() => {
      editor().commands.undo();
    });
    flushTimers();
    expect(textbox()).toHaveTextContent("external");
    expect(saveConfig).toHaveBeenCalledTimes(1);
  });

  it("copies the selection as Markdown", () => {
    setup({ markdown: "# Title\n\nSome **bold** text\n\n- [x] done" });
    const { view } = editor();
    const copy = (from: number, to: number) =>
      view.someProp("clipboardTextSerializer", (serialize) =>
        serialize(view.state.doc.slice(from, to), view),
      );
    expect(copy(0, view.state.doc.content.size)).toBe(
      "# Title\n\nSome **bold** text\n\n- [x] done",
    );
    // Part of one paragraph: "**bold**".
    expect(copy(13, 17)).toBe("**bold**");
  });

  it("toggles a task's checkbox as an edit", () => {
    const { saveConfig } = setup({ markdown: "- [ ] parent\n  - [x] child" });
    const boxes = screen.getAllByRole<HTMLInputElement>("checkbox");
    act(() => {
      fireEvent.click(boxes[1]!);
    });
    flushTimers();
    expect(saveConfig).toHaveBeenCalledWith({
      markdown: "- [ ] parent\n  - [ ] child",
    });
  });

  it("flushes pending text on blur", () => {
    const { saveConfig } = setup();
    type("draft");
    act(() => {
      fireEvent.focus(textbox());
      fireEvent.blur(textbox());
    });
    expect(saveConfig).toHaveBeenCalledWith({ markdown: "draft" });
  });

  it("flushes pending text on unmount", () => {
    const { saveConfig, unmount } = setup();
    type("draft");
    unmount();
    expect(saveConfig).toHaveBeenCalledWith({ markdown: "draft" });
  });

  it("syncs external changes without scheduling a save", () => {
    const { saveConfig, update } = setup({ markdown: "old" });
    update({ markdown: "# New" });
    expect(screen.getByRole("heading", { name: "New" })).toBeInTheDocument();
    flushTimers();
    expect(saveConfig).not.toHaveBeenCalled();
  });

  it("cancels a stale pending save when the note is replaced externally", () => {
    const { saveConfig, update } = setup({ markdown: "old" });
    type("draft");
    update({ markdown: "external" });
    flushTimers();
    expect(textbox()).toHaveTextContent("external");
    expect(saveConfig).not.toHaveBeenCalled();
  });

  it("preserves newer typing when an earlier save echoes through props", () => {
    // Given a save whose prop update has not arrived yet.
    const { saveConfig, update } = setup();
    type("saved");
    flushTimers();

    // When the user keeps typing before the saved value arrives.
    type("saved and newer");
    update({ markdown: "saved" });

    // Then the editor and pending save retain the newer text.
    expect(textbox()).toHaveTextContent("saved and newer");
    flushTimers();
    expect(saveConfig).toHaveBeenLastCalledWith({ markdown: "saved and newer" });
    update({ markdown: "external" });
    expect(textbox()).toHaveTextContent("external");
    type("another draft");
    update({ markdown: "saved and newer" });
    expect(textbox()).toHaveTextContent("saved and newer");
  });

  it.each([
    { name: "Escape", key: "Escape" },
    { name: "Cmd+Enter", key: "Enter", metaKey: true },
    { name: "Ctrl+Enter", key: "Enter", ctrlKey: true },
  ])("saves and leaves the editor on $name", ({ name: _name, ...key }) => {
    // Given pending typing in a focused editor.
    const { saveConfig } = setup();
    type("draft");
    textbox().focus();
    const outer = vi.fn();
    document.addEventListener("keydown", outer);
    // When the leave-editor shortcut is pressed.
    act(() => {
      fireEvent.keyDown(textbox(), key);
    });
    document.removeEventListener("keydown", outer);
    // Then it saves and releases focus without the key reaching other handlers.
    expect(saveConfig).toHaveBeenCalledWith({ markdown: "draft" });
    expect(textbox()).not.toHaveFocus();
    expect(outer).not.toHaveBeenCalled();
  });

  it("keeps Escape for IME composition", () => {
    setup();
    textbox().focus();
    act(() => {
      fireEvent.keyDown(textbox(), { key: "Escape", isComposing: true });
    });
    expect(textbox()).toHaveFocus();
  });

  it("opens links only on Cmd/Ctrl+click", () => {
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    setup({ markdown: "[docs](https://example.com/)" });
    const link = screen.getByRole("link", { name: "docs" });
    act(() => {
      fireEvent.click(link);
    });
    expect(open).not.toHaveBeenCalled();
    act(() => {
      fireEvent.click(link, { metaKey: true });
    });
    expect(open).toHaveBeenCalledWith("https://example.com/", "_blank", "noopener,noreferrer");
  });

  describe("slash menu", () => {
    /** Types `/query`; the plugin resolves its items asynchronously. */
    async function slash(query: string) {
      textbox().focus();
      await act(async () => {
        editor().chain().focus("end").insertContent(`/${query}`).run();
      });
    }

    it("lists the blocks and inserts the chosen one with the keyboard", async () => {
      const { saveConfig } = setup();
      await slash("");
      expect(screen.getAllByRole("option").length).toBeGreaterThan(5);
      expect(screen.getByRole("option", { name: "Text" })).toHaveAttribute("aria-selected", "true");

      // When the user filters, moves down and confirms.
      await act(async () => {
        editor().commands.insertContent("head");
      });
      act(() => {
        fireEvent.keyDown(textbox(), { key: "ArrowDown" });
      });
      expect(screen.getByRole("option", { name: "Heading 2" })).toHaveAttribute(
        "aria-selected",
        "true",
      );
      act(() => {
        fireEvent.keyDown(textbox(), { key: "Enter" });
      });
      act(() => {
        editor().commands.insertContent("Title");
      });

      // Then the command text is replaced by the block.
      expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
      flushTimers();
      expect(saveConfig).toHaveBeenLastCalledWith({ markdown: "## Title" });
    });

    it("inserts a block on click", async () => {
      const { saveConfig } = setup();
      await slash("task");
      act(() => {
        fireEvent.click(screen.getByRole("option", { name: "Task list" }));
      });
      act(() => {
        editor().commands.insertContent("Check battery");
      });
      flushTimers();
      expect(saveConfig).toHaveBeenLastCalledWith({ markdown: "- [ ] Check battery" });
    });

    it("inserts a table without a blank line above it", async () => {
      const { saveConfig } = setup();
      await slash("table");
      act(() => {
        fireEvent.keyDown(textbox(), { key: "Enter" });
      });
      expect(textbox().querySelector("table")).toBeInTheDocument();
      flushTimers();
      expect(saveConfig.mock.lastCall?.[0].markdown).toMatch(/^\|/);
    });

    it("closes on Escape without leaving the editor", async () => {
      setup();
      await slash("");
      expect(screen.getByRole("listbox")).toBeInTheDocument();
      act(() => {
        fireEvent.keyDown(textbox(), { key: "Escape" });
      });
      expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
      expect(textbox()).toHaveFocus();
    });

    it("offers the current time only while there is playback", async () => {
      setup();
      await slash("time");
      expect(screen.queryByRole("option", { name: "Current time" })).not.toBeInTheDocument();
    });

    it("inserts a link to the current time with its absolute time and offset", async () => {
      const { saveConfig } = setup(
        { markdown: "" },
        { startTime: { sec: 100, nsec: 0 }, currentTime: { sec: 112, nsec: 500_000_000 } },
      );
      await slash("time");
      act(() => {
        fireEvent.click(screen.getByRole("option", { name: "Current time" }));
      });
      flushTimers();
      expect(saveConfig.mock.lastCall?.[0].markdown).toMatch(
        /^\[0:00:12\.500\]\(#t=112\.500000000&o=12\.500000000 "clock time"\)$/,
      );
    });

    it("says when nothing matches", async () => {
      setup();
      await slash("zzz");
      expect(screen.getByText("No matching block")).toBeInTheDocument();
    });
  });

  it("formats selected text from the selection toolbar", async () => {
    const { saveConfig } = setup({ markdown: "make this bold" });
    textbox().focus();
    act(() => {
      editor().commands.setTextSelection({ from: 11, to: 15 });
    });
    const bold = await screen.findByRole("button", { name: "Bold" });
    act(() => {
      fireEvent.click(bold);
    });
    flushTimers();
    expect(saveConfig).toHaveBeenLastCalledWith({ markdown: "make this **bold**" });
  });

  it("adds a table row from the table menu", async () => {
    const { saveConfig } = setup({ markdown: "| A | B |\n| - | - |\n| 1 | 2 |" });
    textbox().focus();
    act(() => {
      editor().commands.setTextSelection(4);
    });
    const button = await screen.findByRole("button", { name: "Table rows and columns" });
    act(() => {
      fireEvent.click(button);
    });
    act(() => {
      fireEvent.click(screen.getByRole("menuitem", { name: "Insert row below" }));
    });
    flushTimers();
    const rows = (saveConfig.mock.lastCall?.[0].markdown as string).split("\n");
    expect(rows).toHaveLength(4);
  });
});

describe("time links", () => {
  const link = "[later](#t=112.000000000&o=12.000000000)";

  it.each([
    { name: "the absolute time inside this recording", start: 100, end: 200, want: 112 },
    { name: "the offset in another recording", start: 1000, end: 2000, want: 1012 },
  ])("seek on click to $name", ({ start, end, want }) => {
    const seekPlayback = vi.fn();
    setup(
      { markdown: link },
      {
        seekPlayback,
        startTime: { sec: start, nsec: 0 },
        currentTime: { sec: start, nsec: 0 },
        endTime: { sec: end, nsec: 0 },
      },
    );
    act(() => {
      fireEvent.click(screen.getByText("later"));
    });
    expect(seekPlayback).toHaveBeenCalledWith({ sec: want, nsec: 0 });
  });
});
