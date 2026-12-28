// SPDX-License-Identifier: MPL-2.0

import cx from "clsx";
import { ReactNode } from "react";

import { PanelButton, PanelIconButton } from "@digitalis/suite-base/components/PanelButton";
import { IconButton, InputBase, Typography } from "@digitalis/suite-base/ui";
import { CloseIcon, SearchIcon } from "@digitalis/theme/src/icons";

import classes from "./FilterBar.module.css";

/**
 * What narrows down a panel's content, directly below its toolbar: a {@link FilterField}, a
 * {@link FilterCount}, its toggles, then the rest.
 */
export function FilterBar(props: { children: ReactNode; className?: string }): React.JSX.Element {
  return <div className={cx(classes.bar, props.className)}>{props.children}</div>;
}

/** The filter's text. Escape or the cross empties it; `onClose` closes a bar that opens on demand. */
export function FilterField(props: {
  value: string;
  onChange: (value: string) => void;
  /** Names the field; also the placeholder unless one is given. */
  label: string;
  placeholder?: string;
  /** What is wrong with the text, e.g. an invalid regular expression. */
  error?: string;
  autoFocus?: boolean;
  onClose?: () => void;
}): React.JSX.Element {
  const { value, onChange, label, placeholder, error, autoFocus, onClose } = props;
  return (
    <InputBase
      className={classes.field}
      value={value}
      placeholder={placeholder ?? label}
      autoFocus={autoFocus}
      error={error != undefined}
      title={error}
      inputProps={{ "aria-label": label, spellCheck: false }}
      onChange={(event) => {
        onChange(event.target.value);
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          onChange("");
          onClose?.();
        }
      }}
      startAdornment={<SearchIcon fontSize="small" className={classes.icon} />}
      endAdornment={
        value !== "" && (
          <IconButton
            size="small"
            className={classes.clear}
            title="Clear"
            aria-label="Clear"
            onClick={() => {
              onChange("");
            }}
          >
            <CloseIcon fontSize="small" />
          </IconButton>
        )
      }
    />
  );
}

/** "12 / 340" while something is filtered out, else "340". */
export function FilterCount(props: { shown: number; total: number }): React.JSX.Element {
  const { shown, total } = props;
  return (
    <Typography
      variant="caption"
      noWrap
      color="textSecondary"
      className={classes.count}
      // Room for "9 / 9", so that filtering leaves the field its width
      style={{ minWidth: `${2 * total.toLocaleString().length + 1}ch` }}
      data-testid="filter-count"
    >
      {shown === total
        ? total.toLocaleString()
        : `${shown.toLocaleString()} / ${total.toLocaleString()}`}
    </Typography>
  );
}

/** An option of the filter that is on or off: match case, regular expression. */
export function FilterToggle(props: {
  button: PanelButton;
  active: boolean;
  onToggle: () => void;
}): React.JSX.Element {
  const { button, active, onToggle } = props;
  return (
    <PanelIconButton
      button={button}
      aria-pressed={active}
      color={active ? "primary" : "default"}
      onClick={onToggle}
    />
  );
}
