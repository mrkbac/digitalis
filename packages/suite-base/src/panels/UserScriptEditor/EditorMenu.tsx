// SPDX-License-Identifier: MPL-2.0

import type { EditorView } from "@codemirror/view";

import { Menu } from "@digitalis/suite-base/components/BackClosable";
import { Divider, MenuItem } from "@digitalis/suite-base/ui";

import classes from "./EditorMenu.module.css";
import { type CommandId, commandTitle, findCommand, keysLabel } from "./codemirror/commands";

const GROUPS: readonly (readonly CommandId[])[] = [
  ["goToDefinition", "goToReferences", "goToSymbol"],
  ["rename", "changeAllOccurrences", "quickFix", "formatDocument", "formatSelection"],
  ["cut", "copy", "paste"],
  ["commandPalette"],
];

/** The right-click menu of the code. */
export function EditorMenu({
  view,
  position,
  onClose,
}: {
  view: EditorView;
  position: { top: number; left: number } | undefined;
  onClose: () => void;
}): React.JSX.Element {
  const { readOnly, selection } = view.state;
  const groups = GROUPS.map((ids) =>
    ids
      .map(findCommand)
      .filter(({ id, isEdit }) =>
        id === "formatSelection" && selection.main.empty ? false : !(readOnly && isEdit === true),
      ),
  ).filter((group) => group.length > 0);
  return (
    <Menu
      open={position != undefined}
      onClose={() => {
        onClose();
        view.focus();
      }}
      // Not to what had the focus before: the commands may move it on
      disableRestoreFocus
      anchorEl={view.dom}
      anchorReference="anchorPosition"
      anchorPosition={position}
      slotProps={{ list: { dense: true } }}
    >
      {groups.flatMap((group, index) => [
        ...(index > 0 ? [<Divider key={`divider-${group[0]!.id}`} variant="middle" />] : []),
        ...group.map((command) => (
          <MenuItem
            key={command.id}
            className={classes.item}
            onClick={() => {
              onClose();
              view.focus();
              command.run(view);
            }}
          >
            {commandTitle(command.id)}
            <span className={classes.keys}>{keysLabel(command)}</span>
          </MenuItem>
        )),
      ])}
    </Menu>
  );
}
