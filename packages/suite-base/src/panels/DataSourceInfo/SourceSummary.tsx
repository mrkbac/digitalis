// SPDX-License-Identifier: MPL-2.0

import { Typography } from "@mui/material";
import { useTranslation } from "react-i18next";
import { makeStyles } from "tss-react/mui";

import CopyButton from "@digitalis/suite-base/components/CopyButton";
import { rowActionsOnHover } from "@digitalis/suite-base/components/rowActions";
import { formatTimeAgo } from "@digitalis/suite-base/util/recentSources";
import { fontSize, fontWeight } from "@digitalis/theme";

import { useNow } from "./SourceActions";

export type SummaryRow = {
  label: string;
  value: string;
  /** Secondary text after the value, e.g. a rate */
  detail?: string;
  /** Wall-clock ms shown as "3 days ago" after the value, kept current here (not by the panel) */
  sinceMs?: number;
  /** What the row's copy button copies; defaults to the value. Times copy as raw `sec.nsec`. */
  copy?: string;
  /** Spans the full width, e.g. a long source path */
  wide?: boolean;
};

const useStyles = makeStyles<void, "copy">()((theme, _params, classes) => ({
  root: {
    position: "relative",
    display: "grid",
    gridTemplateColumns: "repeat(auto-fill, minmax(min(100%, 260px), 1fr))",
    columnGap: theme.spacing(2),
    border: `1px solid ${theme.palette.divider}`,
    borderRadius: theme.shape.borderRadius,
    padding: theme.spacing(0.75, 4, 0.75, 1.5),
    marginBlock: theme.spacing(1.5),
    background: theme.palette.background.paper,
  },
  row: {
    display: "grid",
    gridTemplateColumns: "64px minmax(0, 1fr) auto",
    alignItems: "baseline",
    gap: theme.spacing(1),
    paddingBlock: theme.spacing(0.25),
    ...rowActionsOnHover(`.${classes.copy}`),
  },
  wide: { gridColumn: "1 / -1" },
  label: {
    fontSize: fontSize.small,
    fontWeight: fontWeight.strong,
    color: theme.palette.text.secondary,
  },
  // Wraps rather than truncating: every value stays readable in a narrow drawer
  value: {
    overflowWrap: "anywhere",
    fontVariantNumeric: "tabular-nums",
  },
  detail: { color: theme.palette.text.secondary },
  copy: { padding: theme.spacing(0.25), color: theme.palette.text.secondary },
  copyAll: {
    position: "absolute",
    top: 4,
    right: 4,
    color: theme.palette.text.secondary,
  },
}));

/**
 * The source at a glance: one dense line per value. Hovering a line reveals its copy button;
 * the corner button copies the whole summary as `Label: value` lines.
 */
export function SourceSummary({ rows }: { rows: readonly SummaryRow[] }): React.JSX.Element {
  const { classes, cx } = useStyles();
  const { i18n } = useTranslation();
  const now = useNow(10_000);
  const detail = (row: SummaryRow) =>
    row.sinceMs != undefined ? formatTimeAgo(row.sinceMs, now, i18n.language) : row.detail;
  const text = (row: SummaryRow) => {
    const extra = detail(row);
    return extra ? `${row.value} · ${extra}` : row.value;
  };
  return (
    <section className={classes.root} aria-label="Source summary">
      {rows.map((row) => (
        <div key={row.label} className={cx(classes.row, { [classes.wide]: row.wide })}>
          <span className={classes.label}>{row.label}</span>
          <Typography variant="body2" className={classes.value} title={text(row)}>
            {row.value}
            {detail(row) && <span className={classes.detail}> · {detail(row)}</span>}
          </Typography>
          <CopyButton
            className={classes.copy}
            size="small"
            iconSize="small"
            color="inherit"
            aria-label={`Copy ${row.label.toLowerCase()}`}
            title={`Copy ${row.label.toLowerCase()}`}
            getText={() => row.copy ?? row.value}
          />
        </div>
      ))}
      <CopyButton
        className={classes.copyAll}
        size="small"
        iconSize="small"
        color="inherit"
        aria-label="Copy summary"
        title="Copy summary"
        getText={() => rows.map((row) => `${row.label}: ${text(row)}`).join("\n")}
      />
    </section>
  );
}
