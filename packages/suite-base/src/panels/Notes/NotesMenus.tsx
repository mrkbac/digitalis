// SPDX-License-Identifier: MPL-2.0

import Code from "@mui/icons-material/Code";
import FormatBold from "@mui/icons-material/FormatBold";
import FormatItalic from "@mui/icons-material/FormatItalic";
import StrikethroughS from "@mui/icons-material/StrikethroughS";
import TableChart from "@mui/icons-material/TableChart";
import {
  IconButton,
  ListItemIcon,
  Divider,
  ListItemText,
  MenuItem,
  MenuList,
  Paper,
  Popper,
  Tooltip,
  Typography,
} from "@mui/material";
import { ChainedCommands, Editor, isTextSelection } from "@tiptap/core";
import { useEditorState } from "@tiptap/react";
import { BubbleMenu } from "@tiptap/react/menus";
import type { SuggestionOptions } from "@tiptap/suggestion";
import { useCallback, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { makeStyles } from "tss-react/mui";

import { Menu } from "@digitalis/suite-base/components/BackClosable";

import type { SlashCommand } from "./slashCommands";

const useStyles = makeStyles()(({ spacing, zIndex }) => ({
  popper: { zIndex: zIndex.modal },
  slashMenu: { maxHeight: 320, overflowY: "auto", minWidth: 200 },
  noMatch: { padding: spacing(1, 2) },
  toolbar: { display: "flex", padding: spacing(0.25) },
}));

type SlashState = {
  items: SlashCommand[];
  command: (item: SlashCommand) => void;
  rect: () => DOMRect | null;
  index: number;
};

type SlashRender = NonNullable<SuggestionOptions<SlashCommand>["render"]>;

/** State for the `/` menu, fed by the suggestion plugin's render callbacks. */
export function useSlashMenu(): {
  render: SlashRender;
  state: SlashState | undefined;
  isOpen: () => boolean;
} {
  const [state, setState] = useState<SlashState>();
  const stateRef = useRef<SlashState>(undefined);
  const update = useCallback((next: SlashState | undefined) => {
    stateRef.current = next;
    setState(next);
  }, []);

  const render = useCallback<SlashRender>(
    () => ({
      onStart: (props) => {
        update({
          items: props.items,
          command: props.command,
          rect: () => props.clientRect?.() ?? null,
          index: 0,
        });
      },
      onUpdate: (props) => {
        update({
          items: props.items,
          command: props.command,
          rect: () => props.clientRect?.() ?? null,
          index: 0,
        });
      },
      onExit: () => {
        update(undefined);
      },
      onKeyDown: ({ event }) => {
        const current = stateRef.current;
        if (!current || current.items.length === 0) {
          return false;
        }
        const count = current.items.length;
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          const step = event.key === "ArrowDown" ? 1 : -1;
          update({ ...current, index: (current.index + step + count) % count });
          return true;
        }
        if (event.key === "Enter" || event.key === "Tab") {
          current.command(current.items[current.index]!);
          return true;
        }
        return false;
      },
    }),
    [update],
  );

  const isOpen = useCallback(() => stateRef.current != undefined, []);
  return { render, state, isOpen };
}

/** The `/` block menu, anchored at the typed command. */
export function SlashMenu({ state }: { state: SlashState | undefined }): React.JSX.Element | null {
  const { t } = useTranslation("notes");
  const { classes } = useStyles();
  if (!state) {
    return null;
  }
  return (
    <Popper
      open
      placement="bottom-start"
      anchorEl={{ getBoundingClientRect: () => state.rect() ?? new DOMRect() }}
      className={classes.popper}
    >
      <Paper elevation={8} className={classes.slashMenu}>
        {state.items.length === 0 ? (
          <Typography variant="body2" color="text.secondary" className={classes.noMatch}>
            {t("slashNoMatch")}
          </Typography>
        ) : (
          <MenuList dense role="listbox">
            {state.items.map((item, index) => (
              <MenuItem
                key={item.id}
                role="option"
                selected={index === state.index}
                aria-selected={index === state.index}
                ref={
                  index === state.index
                    ? (el) => el?.scrollIntoView({ block: "nearest" })
                    : undefined
                }
                // Keep the editor focused so the command applies at the cursor.
                onMouseDown={(event) => {
                  event.preventDefault();
                }}
                onClick={() => {
                  state.command(item);
                }}
              >
                <ListItemIcon>
                  <item.Icon fontSize="small" />
                </ListItemIcon>
                <ListItemText primary={t(item.titleKey)} />
              </MenuItem>
            ))}
          </MenuList>
        )}
      </Paper>
    </Popper>
  );
}

const MARKS = [
  {
    mark: "bold",
    titleKey: "formatBold",
    Icon: FormatBold,
    toggle: (editor: Editor) => editor.chain().focus().toggleBold().run(),
  },
  {
    mark: "italic",
    titleKey: "formatItalic",
    Icon: FormatItalic,
    toggle: (editor: Editor) => editor.chain().focus().toggleItalic().run(),
  },
  {
    mark: "strike",
    titleKey: "formatStrike",
    Icon: StrikethroughS,
    toggle: (editor: Editor) => editor.chain().focus().toggleStrike().run(),
  },
  {
    mark: "code",
    titleKey: "formatCode",
    Icon: Code,
    toggle: (editor: Editor) => editor.chain().focus().toggleCode().run(),
  },
] as const;

/** Formatting toolbar over selected text. */
export function FormatMenu({ editor }: { editor: Editor }): React.JSX.Element {
  const { t } = useTranslation("notes");
  const { classes } = useStyles();
  const active = useEditorState({
    editor,
    selector: ({ editor: instance }) => MARKS.map(({ mark }) => instance.isActive(mark)),
  });
  return (
    <BubbleMenu
      editor={editor}
      options={{ placement: "top" }}
      style={{ zIndex: 1300 }}
      shouldShow={({ editor: instance, view, state, from, to }) =>
        view.hasFocus() &&
        instance.isEditable &&
        isTextSelection(state.selection) &&
        state.doc.textBetween(from, to).length > 0 &&
        !instance.isActive("codeBlock")
      }
    >
      <Paper elevation={6} role="toolbar" aria-label={t("formatting")} className={classes.toolbar}>
        {MARKS.map(({ mark, titleKey, Icon, toggle }, index) => (
          <Tooltip key={mark} title={t(titleKey)}>
            <IconButton
              size="small"
              aria-label={t(titleKey)}
              aria-pressed={active[index]}
              color={active[index] === true ? "primary" : "default"}
              onMouseDown={(event) => {
                event.preventDefault();
              }}
              onClick={() => toggle(editor)}
            >
              <Icon fontSize="small" />
            </IconButton>
          </Tooltip>
        ))}
      </Paper>
    </BubbleMenu>
  );
}

const TABLE_ACTIONS = [
  [
    { titleKey: "tableRowAbove", run: (chain: ChainedCommands) => chain.addRowBefore() },
    { titleKey: "tableRowBelow", run: (chain: ChainedCommands) => chain.addRowAfter() },
    { titleKey: "tableColumnLeft", run: (chain: ChainedCommands) => chain.addColumnBefore() },
    { titleKey: "tableColumnRight", run: (chain: ChainedCommands) => chain.addColumnAfter() },
  ],
  [
    { titleKey: "tableDeleteRow", run: (chain: ChainedCommands) => chain.deleteRow() },
    { titleKey: "tableDeleteColumn", run: (chain: ChainedCommands) => chain.deleteColumn() },
    { titleKey: "tableDeleteTable", run: (chain: ChainedCommands) => chain.deleteTable() },
  ],
] as const;

/** The table around the cursor, to pin the table button to its corner. */
function cursorTable(editor: Editor): HTMLTableElement | null {
  const { node } = editor.view.domAtPos(editor.state.selection.from);
  return (node instanceof Element ? node : node.parentElement)?.closest("table") ?? null;
}

/** A button on the cursor's table that adds and deletes rows and columns. */
export function TableMenu({ editor }: { editor: Editor }): React.JSX.Element {
  const { t } = useTranslation("notes");
  const { classes } = useStyles();
  const [position, setPosition] = useState<{ top: number; left: number }>();
  return (
    <>
      <BubbleMenu
        editor={editor}
        pluginKey="notesTableMenu"
        // Below the table: above it would cover the panel toolbar when the table comes first.
        options={{ placement: "bottom-end", offset: 4 }}
        style={{ zIndex: 1300 }}
        shouldShow={({ editor: instance, view }) => view.hasFocus() && instance.isActive("table")}
        getReferencedVirtualElement={() => cursorTable(editor)}
      >
        <Paper elevation={6} className={classes.toolbar}>
          <Tooltip title={t("tableActions")}>
            <IconButton
              size="small"
              aria-label={t("tableActions")}
              aria-haspopup="menu"
              onMouseDown={(event) => {
                event.preventDefault();
              }}
              onClick={(event) => {
                const rect = event.currentTarget.getBoundingClientRect();
                setPosition({ top: rect.bottom, left: rect.left });
              }}
            >
              <TableChart fontSize="small" />
            </IconButton>
          </Tooltip>
        </Paper>
      </BubbleMenu>
      {/* Anchored at a position: the button hides once the menu takes focus from the editor. */}
      <Menu
        open={position != undefined}
        anchorReference="anchorPosition"
        anchorPosition={position}
        onClose={() => {
          setPosition(undefined);
        }}
      >
        {TABLE_ACTIONS.flatMap((group, index) => [
          ...(index > 0 ? [<Divider key={`divider${index}`} />] : []),
          ...group.map(({ titleKey, run }) => (
            <MenuItem
              key={titleKey}
              dense
              onClick={() => {
                setPosition(undefined);
                run(editor.chain().focus()).run();
              }}
            >
              {t(titleKey)}
            </MenuItem>
          )),
        ])}
      </Menu>
    </>
  );
}
