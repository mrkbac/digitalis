// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import cx from "clsx";
import { memo, ReactElement } from "react";

import { ParameterValue } from "@digitalis/suite";
import CopyButton from "@digitalis/suite-base/components/CopyButton";
import { PanelIconButton } from "@digitalis/suite-base/components/PanelButton";
import { Checkbox, Typography } from "@digitalis/suite-base/ui";
import { findShortcut } from "@digitalis/suite-base/util/keyboardShortcuts";
import { ChevronRightIcon, ExpandMoreIcon } from "@digitalis/theme/src/icons";

import { ParameterEditor } from "./ParameterEditor";
import classes from "./ParameterRow.module.css";
import { PARAMETERS_BUTTONS } from "./buttons";
import { PARAMETERS_SHORTCUT } from "./shortcuts";
import { DiffStatus, formatValue, parameterType, Row } from "./utils";

const INDENT_PX = 14;

export type ParameterRowProps = {
  row: Row;
  collapsed: boolean;
  onToggle: (key: string) => void;
  value: ParameterValue;
  canSet: boolean;
  onSubmit: (name: string, value: ParameterValue) => void;
  highlighted: boolean;
  /** Only set while comparing to a snapshot */
  diff?: DiffStatus;
  snapshotValue?: ParameterValue;
  selected: boolean;
  /** Toggles whether `name` is selected for restoring */
  onToggleSelected: (name: string) => void;
};

export const ParameterRow = memo(function ParameterRowImpl(props: ParameterRowProps): ReactElement {
  const { row, collapsed, onToggle } = props;
  const indent = { paddingLeft: row.depth * INDENT_PX };

  if (row.kind === "group") {
    return (
      <div
        role="treeitem"
        aria-expanded={!collapsed}
        tabIndex={0}
        className={cx(classes.row, classes.groupRow)}
        onClick={() => {
          onToggle(row.key);
        }}
        onKeyDown={(event) => {
          if (findShortcut([PARAMETERS_SHORTCUT.toggleNamespace], event)) {
            event.preventDefault();
            onToggle(row.key);
          }
        }}
      >
        <div className={classes.name} style={indent}>
          {collapsed ? (
            <ChevronRightIcon className={classes.chevron} />
          ) : (
            <ExpandMoreIcon className={classes.chevron} />
          )}
          <span className={classes.label} title={row.key}>
            {row.label}
          </span>
          <Typography variant="caption" className={classes.count}>
            {row.count}
          </Typography>
        </div>
      </div>
    );
  }

  const { value, canSet, onSubmit, highlighted, diff, snapshotValue, selected, onToggleSelected } =
    props;
  const name = row.key;
  const removed = diff === "removed";
  const shown = removed ? snapshotValue : value;
  const canApply = canSet && (diff === "changed" || diff === "removed");

  return (
    <div
      role="treeitem"
      className={cx(
        classes.row,
        highlighted && classes.changed,
        diff === "added" && classes.diff_added,
        removed && classes.diff_removed,
        diff === "changed" && classes.diff_changed,
      )}
    >
      <div className={classes.name} style={indent}>
        <span className={classes.chevron} />
        <span className={classes.label} title={name}>
          {row.label}
        </span>
      </div>
      <span className={classes.badge}>{parameterType(shown)}</span>
      <div className={classes.value}>
        {canSet && !removed ? (
          <ParameterEditor name={name} value={value} onSubmit={onSubmit} />
        ) : (
          <Typography
            variant="body2"
            className={classes.readonly}
            title={formatValue(shown)}
            color="textSecondary"
          >
            {formatValue(shown)}
          </Typography>
        )}
        {diff === "changed" && (
          <Typography
            variant="body2"
            className={classes.previous}
            title={formatValue(snapshotValue)}
          >
            {formatValue(snapshotValue)}
          </Typography>
        )}
      </div>
      {canApply && (
        <>
          <PanelIconButton
            button={PARAMETERS_BUTTONS.restoreValue}
            aria-label={`Restore ${name}`}
            onClick={() => {
              onSubmit(name, snapshotValue);
            }}
          />
          <Checkbox
            size="small"
            checked={selected}
            slotProps={{ input: { "aria-label": `Select ${name}` } }}
            onChange={() => {
              onToggleSelected(name);
            }}
          />
        </>
      )}
      <div className={classes.actions}>
        <CopyButton
          edge="end"
          size="small"
          iconSize="small"
          getText={() => `${name}: ${formatValue(shown)}`}
        />
      </div>
    </div>
  );
});
