// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { subtract } from "@foxglove/rostime";
import { Editor, Extension, JSONContent } from "@tiptap/core";
import { Image } from "@tiptap/extension-image";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import { Paragraph } from "@tiptap/extension-paragraph";
import { TableKit } from "@tiptap/extension-table";
import { Placeholder } from "@tiptap/extensions";
import { Markdown } from "@tiptap/markdown";
import { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { EditorState, Plugin } from "@tiptap/pm/state";
import { EditorContent, useEditor } from "@tiptap/react";
import { StarterKit } from "@tiptap/starter-kit";
import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { useDebouncedCallback } from "use-debounce";

import { useMessagePipelineGetter } from "@digitalis/suite-base/components/MessagePipeline";
import PanelToolbar from "@digitalis/suite-base/components/PanelToolbar";
import Stack from "@digitalis/suite-base/components/Stack";
import { useAppTimeFormat } from "@digitalis/suite-base/hooks/useAppTimeFormat";
import { SaveConfig } from "@digitalis/suite-base/types/panels";
import type { Style } from "@digitalis/suite-base/ui/shared";
import { formatDuration } from "@digitalis/suite-base/util/formatTime";
import { findShortcut } from "@digitalis/suite-base/util/keyboardShortcuts";

import classes from "./Notes.module.css";
import { FormatMenu, SlashMenu, TableMenu, useSlashMenu } from "./NotesMenus";
import { NOTES_SHORTCUTS } from "./shortcuts";
import {
  filterSlashCommands,
  SLASH_COMMANDS,
  SlashCommands,
  timeSlashCommand,
} from "./slashCommands";
import { parseTimeLinkHref, resolveTimeLink, timeLinkHref } from "./timeLinks";
import { NotesConfig } from "./types";
import { useNotesSettings } from "./useNotesSettings";

/** Each save writes the layout, so batch keystrokes. */
export const SAVE_DEBOUNCE_MS = 500;

/**
 * The note as stored Markdown. Empty paragraphs around blocks (the one that keeps the end
 * clickable, or the one left above a table inserted on the first line) are not content.
 */
function noteMarkdown(editor: Editor, doc: ProseMirrorNode = editor.state.doc): string {
  const markdown = editor.markdown?.serialize(doc.toJSON() as JSONContent) ?? "";
  return markdown.replace(/^\n+/, "").trimEnd();
}

/**
 * Paragraph lines that start like a block (`# `, `- `, `1. `, `---`) are escaped, so text loaded
 * from `\# literal` stays text when the note is saved and reloaded. (`>` is already written as
 * `&gt;`.)
 */
function escapeBlockStarts(markdown: string): string {
  return markdown
    .replace(/^( {0,3})(#{1,6}(?=[ \t]|$)|[-+](?=[ \t]|$)|[-=]+[ \t]*$)/gm, "$1\\$2")
    .replace(/^( {0,3}\d{1,9})([.)])(?=[ \t]|$)/gm, "$1\\$2");
}

const LiteralParagraph = Paragraph.extend({
  renderMarkdown(node, helpers, context) {
    return escapeBlockStarts(this.parent?.(node, helpers, context) ?? "");
  },
});

/** Copies selections as Markdown, so pasting into a chat or ticket keeps the formatting. */
const MarkdownClipboard = Extension.create({
  name: "markdownClipboard",
  addProseMirrorPlugins() {
    const { editor } = this;
    return [
      new Plugin({
        props: {
          clipboardTextSerializer: (slice) => {
            const content = slice.content.toJSON() as object[] | null;
            const blocks =
              slice.content.firstChild?.isInline === true
                ? [{ type: "paragraph", content }]
                : (content ?? []);
            return (
              editor.markdown?.serialize({ type: "doc", content: blocks }).trim() ??
              slice.content.textBetween(0, slice.content.size, "\n\n")
            );
          },
        },
      }),
    ];
  },
});

type Props = { config: NotesConfig; saveConfig: SaveConfig<NotesConfig> };

/** Layout notes edited as formatted text and stored as Markdown, with autosave. */
export function Notes({ config, saveConfig }: Props): React.JSX.Element {
  const { t } = useTranslation("notes");
  const textRef = useRef(config.markdown);

  useNotesSettings(config, saveConfig);

  const lastSavedRef = useRef<string | undefined>(undefined);
  const save = useDebouncedCallback((text: string) => {
    lastSavedRef.current = text;
    saveConfig({ markdown: text });
  }, SAVE_DEBOUNCE_MS);
  useEffect(
    () => () => {
      save.flush();
    },
    [save],
  );

  const slash = useSlashMenu();
  const getMessagePipeline = useMessagePipelineGetter();
  const { formatTime } = useAppTimeFormat();

  /** A link to the current playback time, labelled with its offset from the start. */
  const currentTimeLink = (): JSONContent | undefined => {
    const { currentTime, startTime } = getMessagePipeline().playerState.activeData ?? {};
    if (!currentTime || !startTime) {
      return undefined;
    }
    return {
      type: "text",
      text: formatDuration(subtract(currentTime, startTime)),
      marks: [
        {
          type: "link",
          attrs: { href: timeLinkHref(currentTime, startTime), title: formatTime(currentTime) },
        },
      ],
    };
  };

  const editor = useEditor({
    extensions: [
      // Underline has no Markdown syntax, so it would not survive a save.
      StarterKit.configure({
        underline: false,
        paragraph: false,
        link: { openOnClick: false, autolink: true },
      }),
      LiteralParagraph,
      TaskList,
      TaskItem.configure({ nested: true }),
      TableKit,
      Image.configure({ inline: true }),
      Placeholder.configure({ placeholder: t("placeholder") }),
      SlashCommands.configure({
        items: ({ query }) => {
          const timeLink = currentTimeLink();
          const commands = timeLink
            ? [...SLASH_COMMANDS, timeSlashCommand(timeLink)]
            : SLASH_COMMANDS;
          return filterSlashCommands(query, (command) => t(command.titleKey), commands);
        },
        render: slash.render,
      }),
      Markdown,
      MarkdownClipboard,
    ],
    content: config.markdown,
    contentType: "markdown",
    // A note is only saved when a transaction changes its Markdown, so opening or focusing it
    // (which adds the trailing paragraph) never rewrites it.
    onUpdate: ({ editor: instance, transaction }) => {
      const text = noteMarkdown(instance);
      if (text === noteMarkdown(instance, transaction.before)) {
        return;
      }
      textRef.current = text;
      save(text);
    },
    onBlur: () => save.flush(),
    editorProps: {
      attributes: {
        "aria-label": t("edit"),
        "aria-multiline": "true",
        role: "textbox",
      },
      handleKeyDown: (view, event) => {
        // Esc during IME composition dismisses the candidates, and with the `/` menu open it
        // closes the menu; neither may leave the editor.
        if (
          event.isComposing ||
          slash.isOpen() ||
          findShortcut(NOTES_SHORTCUTS, event)?.id !== "notes.finish"
        ) {
          return false;
        }
        event.preventDefault();
        event.stopPropagation();
        save.flush();
        view.dom.blur();
        return true;
      },
      handleDOMEvents: {
        // Time links seek on click; other links open on Mod+click so a plain click can place
        // the cursor inside them.
        click: (_view, event) => {
          const link = (event.target as HTMLElement | null)?.closest("a");
          const timeLink = parseTimeLinkHref(link?.getAttribute("href"));
          if (timeLink) {
            const { seekPlayback, playerState } = getMessagePipeline();
            const { startTime, endTime } = playerState.activeData ?? {};
            if (seekPlayback && startTime && endTime) {
              event.preventDefault();
              seekPlayback(resolveTimeLink(timeLink, startTime, endTime));
            }
            return false;
          }
          if (!link || !(event.metaKey || event.ctrlKey)) {
            return false;
          }
          event.preventDefault();
          window.open(link.href, "_blank", "noopener,noreferrer");
          return true;
        },
      },
    },
  });

  useEffect(() => {
    const isSaveEcho = config.markdown === lastSavedRef.current;
    lastSavedRef.current = undefined;
    if (isSaveEcho) {
      return;
    }
    if (textRef.current === config.markdown) {
      return;
    }
    save.cancel();
    textRef.current = config.markdown;
    editor.commands.setContent(config.markdown, {
      contentType: "markdown",
      emitUpdate: false,
    });
    // A replaced note starts a new undo history; undo must not bring back the old one.
    const { state } = editor;
    editor.view.updateState(
      EditorState.create({ doc: state.doc, plugins: state.plugins, selection: state.selection }),
    );
  }, [config.markdown, editor, save]);

  return (
    <Stack fullHeight>
      <PanelToolbar />
      <EditorContent
        editor={editor}
        className={classes.editor}
        style={
          config.fontSize != undefined
            ? ({ "--notes-font-size": `${config.fontSize}px` } as Style)
            : undefined
        }
      />
      <SlashMenu state={slash.state} />
      <FormatMenu editor={editor} />
      <TableMenu editor={editor} />
    </Stack>
  );
}
