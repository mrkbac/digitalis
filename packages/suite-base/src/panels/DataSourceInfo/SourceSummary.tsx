// SPDX-License-Identifier: MPL-2.0

import { Typography } from "@mui/material";
import { makeStyles } from "tss-react/mui";

import CopyButton from "@digitalis/suite-base/components/CopyButton";

export type SummaryRow = {
  label: string;
  value: string;
  /** Secondary text after the value, e.g. a rate or "3 days ago" */
  detail?: string;
  /** What the row's copy button copies; defaults to the value. Times copy as raw `sec.nsec`. */
  copy?: string;
  /** Spans the full width, e.g. a long source path */
  wide?: boolean;
};

const useStyles = makeStyles<void, "copy">()((theme, _params, classes) => ({
  root: {
    position: "relative",
    display: "grid",
    gridTemplateColumns: "repeat(auto-fill, minmax(260px, 1fr))",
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
    paddingBlock: 2,
    [`&:hover .${classes.copy}, & .${classes.copy}:focus-visible`]: {
      opacity: 1,
    },
  },
  wide: { gridColumn: "1 / -1" },
  label: {
    fontSize: 10,
    fontWeight: 600,
    textTransform: "uppercase",
    letterSpacing: "0.08em",
    color: theme.palette.text.secondary,
  },
  // Wraps rather than truncating: every value stays readable in a narrow drawer
  value: {
    overflowWrap: "anywhere",
    fontVariantNumeric: "tabular-nums",
  },
  detail: { color: theme.palette.text.secondary },
  copy: { opacity: 0, padding: 2 },
  copyAll: { position: "absolute", top: 2, right: 2 },
}));

/**
 * The source at a glance: one dense line per value. Hovering a line reveals its copy button;
 * the corner button copies the whole summary as `Label: value` lines.
 */
export function SourceSummary({ rows }: { rows: readonly SummaryRow[] }): React.JSX.Element {
  const { classes, cx } = useStyles();
  const text = (row: SummaryRow) => (row.detail ? `${row.value} · ${row.detail}` : row.value);
  return (
    <section className={classes.root} aria-label="Source summary">
      {rows.map((row) => (
        <div key={row.label} className={cx(classes.row, { [classes.wide]: row.wide })}>
          <span className={classes.label}>{row.label}</span>
          <Typography variant="body2" className={classes.value} title={text(row)}>
            {row.value}
            {row.detail && <span className={classes.detail}> · {row.detail}</span>}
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
