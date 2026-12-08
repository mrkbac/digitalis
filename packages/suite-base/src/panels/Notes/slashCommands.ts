// SPDX-License-Identifier: MPL-2.0

import Checklist from "@mui/icons-material/Checklist";
import DataObject from "@mui/icons-material/DataObject";
import FormatListBulleted from "@mui/icons-material/FormatListBulleted";
import FormatListNumbered from "@mui/icons-material/FormatListNumbered";
import FormatQuote from "@mui/icons-material/FormatQuote";
import HorizontalRule from "@mui/icons-material/HorizontalRule";
import Notes from "@mui/icons-material/Notes";
import Schedule from "@mui/icons-material/Schedule";
import TableChart from "@mui/icons-material/TableChart";
import Title from "@mui/icons-material/Title";
import { ChainedCommands, Extension, JSONContent } from "@tiptap/core";
import { PluginKey } from "@tiptap/pm/state";
import { Suggestion, SuggestionOptions } from "@tiptap/suggestion";

import type { notes } from "@digitalis/suite-base/i18n/en/notes";

/** A block the `/` menu inserts in place of the typed command. */
export type SlashCommand = {
  id: string;
  titleKey: keyof typeof notes;
  /** Extra words the filter matches, besides the title. */
  keywords: string[];
  Icon: typeof Title;
  run: (chain: ChainedCommands) => ChainedCommands;
};

export const SLASH_COMMANDS: readonly SlashCommand[] = [
  {
    id: "text",
    titleKey: "slashText",
    keywords: ["paragraph", "plain"],
    Icon: Notes,
    run: (chain) => chain.setParagraph(),
  },
  ...([1, 2, 3] as const).map(
    (level): SlashCommand => ({
      id: `heading${level}`,
      titleKey: `slashHeading${level}`,
      keywords: ["heading", "title", `h${level}`],
      Icon: Title,
      run: (chain) => chain.setHeading({ level }),
    }),
  ),
  {
    id: "bulletList",
    titleKey: "slashBulletList",
    keywords: ["list", "unordered", "ul"],
    Icon: FormatListBulleted,
    run: (chain) => chain.toggleBulletList(),
  },
  {
    id: "orderedList",
    titleKey: "slashOrderedList",
    keywords: ["list", "ordered", "numbered", "ol"],
    Icon: FormatListNumbered,
    run: (chain) => chain.toggleOrderedList(),
  },
  {
    id: "taskList",
    titleKey: "slashTaskList",
    keywords: ["todo", "checkbox", "checklist", "task"],
    Icon: Checklist,
    run: (chain) => chain.toggleTaskList(),
  },
  {
    id: "quote",
    titleKey: "slashQuote",
    keywords: ["blockquote", "citation"],
    Icon: FormatQuote,
    run: (chain) => chain.toggleBlockquote(),
  },
  {
    id: "codeBlock",
    titleKey: "slashCodeBlock",
    keywords: ["code", "pre", "snippet"],
    Icon: DataObject,
    run: (chain) => chain.toggleCodeBlock(),
  },
  {
    id: "table",
    titleKey: "slashTable",
    keywords: ["grid", "columns"],
    Icon: TableChart,
    run: (chain) => chain.insertTable({ rows: 3, cols: 3, withHeaderRow: true }),
  },
  {
    id: "divider",
    titleKey: "slashDivider",
    keywords: ["rule", "hr", "line", "separator"],
    Icon: HorizontalRule,
    run: (chain) => chain.setHorizontalRule(),
  },
];

/** Inserts a link to the current playback time; offered only while there is one. */
export function timeSlashCommand(link: JSONContent): SlashCommand {
  return {
    id: "time",
    titleKey: "slashTime",
    keywords: ["timestamp", "now", "playback", "seek"],
    Icon: Schedule,
    run: (chain) => chain.insertContent([link, { type: "text", text: " " }]),
  };
}

/** Commands whose title or keywords start with a word of the query, case-insensitive. */
export function filterSlashCommands(
  query: string,
  title: (command: SlashCommand) => string,
  commands: readonly SlashCommand[] = SLASH_COMMANDS,
): SlashCommand[] {
  const needle = query.trim().toLowerCase();
  if (needle === "") {
    return [...commands];
  }
  return commands.filter((command) =>
    [title(command), ...command.keywords].some((text) =>
      text
        .toLowerCase()
        .split(/\s+/)
        .some((word) => word.startsWith(needle)),
    ),
  );
}

export const slashPluginKey = new PluginKey("notesSlashCommands");

type SlashOptions = Pick<SuggestionOptions<SlashCommand>, "items" | "render">;

/** Opens the block menu when `/` is typed at the start of a word. */
export const SlashCommands = Extension.create<SlashOptions>({
  name: "slashCommands",
  addOptions: () => ({ items: () => [], render: undefined }),
  addProseMirrorPlugins() {
    return [
      Suggestion<SlashCommand>({
        editor: this.editor,
        pluginKey: slashPluginKey,
        char: "/",
        items: this.options.items,
        render: this.options.render,
        command: ({ editor, range, props }) => {
          props.run(editor.chain().focus().deleteRange(range)).run();
        },
      }),
    ];
  },
});
