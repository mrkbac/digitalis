// SPDX-License-Identifier: MPL-2.0

import { IconButton, InputBase, Typography, iconButtonClasses } from "@mui/material";
import { ReactNode } from "react";
import { makeStyles } from "tss-react/mui";

import { PanelButton, PanelIconButton } from "@digitalis/suite-base/components/PanelButton";
import { controlHeight, radius } from "@digitalis/theme";
import { CloseIcon, SearchIcon } from "@digitalis/theme/src/icons";

const useStyles = makeStyles()((theme) => ({
  bar: {
    display: "flex",
    flex: "none",
    alignItems: "center",
    gap: theme.spacing(0.5),
    padding: theme.spacing(0.5, 0.75),
    borderBottom: `1px solid ${theme.palette.divider}`,

    [`& > .${iconButtonClasses.root}, & > span > .${iconButtonClasses.root}`]: {
      minWidth: controlHeight.dense,
      height: controlHeight.dense,
      padding: theme.spacing(0.5),
      borderRadius: radius.control,
    },
    "@media (pointer: coarse)": {
      [`& > .${iconButtonClasses.root}, & > span > .${iconButtonClasses.root}`]: {
        minWidth: controlHeight.touch,
        height: controlHeight.touch,
      },
    },
  },
  field: {
    flex: "1 1 auto",
    minWidth: 0,
    height: controlHeight.dense,
    gap: theme.spacing(0.5),
    paddingInline: theme.spacing(0.75, 0.25),
    borderRadius: radius.control,
    backgroundColor: theme.palette.action.hover,
    font: "inherit",

    "& input": { padding: 0 },
    "&.Mui-focused": { boxShadow: `inset 0 0 0 1px ${theme.palette.primary.main}` },
    "&.Mui-error": { boxShadow: `inset 0 0 0 1px ${theme.palette.error.main}` },
    "@media (pointer: coarse)": { height: controlHeight.touch },
  },
  icon: { color: theme.palette.text.secondary },
  clear: { padding: theme.spacing(0.25) },
  count: { flex: "none", textAlign: "end", fontVariantNumeric: "tabular-nums" },
}));

/**
 * What narrows down a panel's content, directly below its toolbar: a {@link FilterField}, a
 * {@link FilterCount}, its toggles, then the rest.
 */
export function FilterBar(props: { children: ReactNode; className?: string }): React.JSX.Element {
  const { classes, cx } = useStyles();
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
  const { classes } = useStyles();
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
  const { classes } = useStyles();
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
