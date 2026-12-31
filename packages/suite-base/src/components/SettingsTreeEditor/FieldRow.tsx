// SPDX-License-Identifier: MPL-2.0

import cx from "clsx";
import { useEffect, useRef } from "react";

import { Immutable } from "@digitalis/suite";
import { InfoTooltip } from "@digitalis/suite-base/components/InfoTooltip";
import classes from "@digitalis/suite-base/components/SettingsTreeEditor/FieldEditor.module.css";
import {
  EditorSettingsTreeField,
  FieldEditorProps,
} from "@digitalis/suite-base/components/SettingsTreeEditor/types";
import Stack from "@digitalis/suite-base/components/Stack";
import { Tooltip, Typography } from "@digitalis/suite-base/ui";
import { ErrorIcon, WarningIcon } from "@digitalis/theme/src/icons";

import { scrollSettingsRowIntoView, useIsHighlighted } from "./settingsHighlight";
import highlight from "./settingsHighlight.module.css";

function FieldLabel({
  field,
}: Readonly<{ field: Immutable<EditorSettingsTreeField> }>): React.JSX.Element {
  if (field.input === "vec2" || field.input === "vec3") {
    const labels = field.labels ?? ["X", "Y", "Z"].slice(0, field.input === "vec2" ? 2 : 3);
    return (
      <div className={classes.multiLabelWrapper}>
        {field.help ? (
          <InfoTooltip
            className={classes.fieldLabelHelp}
            title={<Typography variant="subtitle2">{field.help}</Typography>}
            placement="top"
            arrow
          >
            <Typography variant="subtitle2" noWrap color="textSecondary">
              {field.label}
            </Typography>
          </InfoTooltip>
        ) : (
          <Typography
            title={field.label}
            variant="subtitle2"
            noWrap
            color="textSecondary"
            style={{ flex: "auto" }}
          >
            {field.label}
          </Typography>
        )}
        {labels.map((label, index) => (
          <Typography
            key={label}
            title={field.label}
            variant="subtitle2"
            noWrap
            color="textSecondary"
            style={{ gridColumn: index === 0 ? "span 1" : "2 / span 1", flex: "auto" }}
          >
            {label}
          </Typography>
        ))}
      </div>
    );
  } else {
    const label = (
      <Typography
        className={classes.fieldLabel}
        // The help tooltip covers it; a native title would show on top
        title={field.help ? undefined : field.label}
        variant="subtitle2"
      >
        {field.label}
      </Typography>
    );
    // Help shows on hover, and on a tap where there is no hover
    return field.help ? (
      <InfoTooltip
        className={classes.fieldLabelHelp}
        title={<Typography variant="subtitle2">{field.help}</Typography>}
        placement="top"
        arrow
      >
        {label}
      </InfoTooltip>
    ) : (
      label
    );
  }
}

type FieldRowProps = Pick<FieldEditorProps, "field" | "path" | "indent"> & {
  children: React.ReactNode;
  /** Shown beside the label while the row is pointed at or in use */
  action?: React.ReactNode;
  /** The row replaces one that had the focus */
  takesFocus?: boolean;
  onFocus?: () => void;
};

export function FieldRow(props: Readonly<FieldRowProps>): React.JSX.Element {
  const indent = Math.min(props.indent ?? props.path.length, 4);
  const paddingLeft = 0.75 + 2 * (indent - 1);
  const highlighted = useIsHighlighted(props.path);
  const labelRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (highlighted) {
      if (labelRef.current) {
        scrollSettingsRowIntoView(labelRef.current, "smooth");
      }
    }
  }, [highlighted]);
  const takesFocus = useRef(props.takesFocus);
  useEffect(() => {
    if (takesFocus.current === true) {
      labelRef.current?.nextElementSibling?.querySelector("input")?.focus();
    }
  }, []);

  return (
    <>
      <Stack
        ref={labelRef}
        className={cx(classes.labelCell, highlighted && highlight.highlighted)}
        direction="row"
        alignItems="center"
        justifyContent="flex-end"
        gap={0.5}
        paddingLeft={paddingLeft}
        fullHeight
        data-testid="FieldEditor"
      >
        {props.field.error && (
          <InfoTooltip
            className={classes.statusIcon}
            arrow
            placement="top"
            aria-label={props.field.error}
            title={<Typography variant="subtitle2">{props.field.error}</Typography>}
          >
            <ErrorIcon color="error" fontSize="small" />
          </InfoTooltip>
        )}
        {!props.field.error && props.field.warning && (
          <InfoTooltip
            className={classes.statusIcon}
            arrow
            placement="top"
            aria-label={props.field.warning}
            title={<Typography variant="subtitle2">{props.field.warning}</Typography>}
          >
            <WarningIcon color="warning" fontSize="small" data-testid="FieldEditor-warning" />
          </InfoTooltip>
        )}
        <FieldLabel field={props.field} />
        {props.action}
      </Stack>
      <Tooltip
        arrow
        placement="right"
        title={
          props.field.tooltip ? (
            <Typography variant="subtitle2">{props.field.tooltip}</Typography>
          ) : undefined
        }
      >
        <div
          onFocus={props.onFocus}
          className={cx(
            classes.fieldWrapper,
            highlighted && highlight.highlighted,
            props.field.error != undefined && classes.error,
            props.field.error == undefined && props.field.warning != undefined && classes.warning,
          )}
        >
          {props.children}
        </div>
      </Tooltip>
      {props.field.caption && (
        <Typography
          variant="caption"
          color="text.secondary"
          className={classes.caption}
          data-testid="FieldEditor-caption"
        >
          {props.field.caption}
        </Typography>
      )}
      <Stack paddingBottom={0.25} style={{ gridColumn: "span 2" }} />
    </>
  );
}
