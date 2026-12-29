// SPDX-License-Identifier: MPL-2.0

import { Menu } from "@digitalis/suite-base/components/BackClosable";
import templates from "@digitalis/suite-base/players/UserScriptPlayer/transformerWorker/typescript/templates";
import { MenuItem } from "@digitalis/suite-base/ui";

import classes from "./ScriptToolbar.module.css";

/** What a new script starts from. */
export function NewScriptMenu({
  anchorEl,
  onClose,
  addNewScript,
}: {
  /** Open while there is one. */
  anchorEl: HTMLElement | undefined;
  onClose: () => void;
  addNewScript: (sourceCode: string) => void;
}): React.JSX.Element {
  return (
    <Menu
      open={anchorEl != undefined}
      anchorEl={anchorEl}
      onClose={onClose}
      className={classes.menu}
      slotProps={{ list: { dense: true } }}
    >
      {templates.map(({ name, description, template }) => (
        <MenuItem
          key={name}
          className={classes.template}
          onClick={() => {
            onClose();
            addNewScript(template);
          }}
        >
          {name}
          <span className={classes.description}>{description}</span>
        </MenuItem>
      ))}
    </Menu>
  );
}
