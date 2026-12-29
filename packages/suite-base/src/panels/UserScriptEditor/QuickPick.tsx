// SPDX-License-Identifier: MPL-2.0

import { EditorView } from "@codemirror/view";
import { useEffect, useMemo, useRef, useState } from "react";

import {
  type Command,
  type RankedCommand,
  rankCommands,
} from "@digitalis/suite-base/components/CommandPalette/commands";
import { HighlightChars } from "@digitalis/suite-base/components/HighlightChars";
import { useBackCloses } from "@digitalis/suite-base/hooks/useNarrowWindow";
import { InputBase, List, ListItemButton, Paper, Typography } from "@digitalis/suite-base/ui";

import classes from "./QuickPick.module.css";
import type { Pick } from "./codemirror/host";

/** A searchable list over the code, as VS Code has for commands, symbols and places. */
export function QuickPick({
  view,
  pick,
  onClose,
}: {
  view: EditorView;
  pick: Pick;
  onClose: () => void;
}): React.JSX.Element {
  const [query, setQuery] = useState(pick.initialQuery ?? "");
  const [selected, setSelected] = useState(Math.max(0, pick.selectedIndex ?? 0));
  const listRef = useRef<HTMLUListElement>(null);
  const [start] = useState(() => view.scrollSnapshot());

  const results: RankedCommand[] = useMemo(
    () => [
      ...(pick.itemsOf?.(query) ?? []).map((command) => ({
        command,
        positions: new Set<number>(),
      })),
      ...rankCommands(pick.items, query, []),
    ],
    [pick, query],
  );
  const selectedIndex = Math.min(selected, results.length - 1);
  const selectedId = results[selectedIndex]?.command.id;

  useEffect(() => {
    listRef.current?.children[selectedIndex]?.scrollIntoView({ block: "nearest" });
  }, [selectedIndex]);

  useEffect(() => {
    const place = selectedId != undefined ? pick.preview?.get(selectedId) : undefined;
    if (place) {
      view.dispatch({
        effects: EditorView.scrollIntoView(place.from, { y: "nearest", yMargin: 60 }),
      });
    }
  }, [pick, selectedId, view]);

  const cancel = () => {
    onClose();
    view.dispatch({ effects: start });
    view.focus();
  };
  const run = ({ run: runItem }: Command) => {
    onClose();
    runItem?.();
  };
  useBackCloses({ open: true, onClose: cancel });

  return (
    <Paper
      elevation={8}
      className={classes.root}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) {
          onClose();
        }
      }}
    >
      <InputBase
        autoFocus
        className={classes.field}
        placeholder={pick.placeholder}
        value={query}
        inputProps={{
          role: "combobox",
          "aria-expanded": true,
          "aria-label": pick.placeholder,
          autoCapitalize: "off",
          autoCorrect: "off",
          spellCheck: false,
          onFocus: (event) => {
            event.target.select();
          },
        }}
        onChange={(event) => {
          setQuery(event.target.value);
          setSelected(0);
        }}
        onKeyDown={(event) => {
          const count = results.length;
          const result = results[selectedIndex];
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            const step = event.key === "ArrowDown" ? 1 : -1;
            setSelected(count === 0 ? 0 : (selectedIndex + step + count) % count);
          } else if (event.key === "Enter") {
            if (result) {
              run(result.command);
            }
          } else if (event.key === "Escape") {
            cancel();
          } else {
            return;
          }
          event.preventDefault();
          event.stopPropagation();
        }}
      />
      {results.length === 0 ? (
        <Typography variant="body2" className={classes.empty}>
          {pick.emptyText}
        </Typography>
      ) : (
        <List dense role="listbox" ref={listRef} className={classes.list}>
          {results.map(({ command, positions }, index) => (
            <ListItemButton
              key={command.id}
              role="option"
              aria-selected={index === selectedIndex}
              selected={index === selectedIndex}
              className={classes.item}
              // Keeps the focus, and so the keyboard on a phone, until the item has run
              onMouseDown={(event) => {
                event.preventDefault();
              }}
              onClick={() => {
                run(command);
              }}
            >
              <span className={classes.title}>
                <HighlightChars str={command.title} indices={positions} />
              </span>
              {(command.group ?? command.shortcut) != undefined && (
                <span className={classes.side}>{command.group ?? command.shortcut}</span>
              )}
            </ListItemButton>
          ))}
        </List>
      )}
    </Paper>
  );
}
