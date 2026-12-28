// SPDX-License-Identifier: MPL-2.0

import cx from "clsx";
import { useTranslation } from "react-i18next";

import CopyButton from "@digitalis/suite-base/components/CopyButton";
import { Typography } from "@digitalis/suite-base/ui";
import { formatTimeAgo } from "@digitalis/suite-base/util/recentSources";

import { useNow } from "./SourceActions";
import classes from "./SourceSummary.module.css";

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

/**
 * The source at a glance: one dense line per value. Hovering a line reveals its copy button;
 * the corner button copies the whole summary as `Label: value` lines.
 */
export function SourceSummary({ rows }: { rows: readonly SummaryRow[] }): React.JSX.Element {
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
        <div key={row.label} className={cx(classes.row, row.wide === true && classes.wide)}>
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
