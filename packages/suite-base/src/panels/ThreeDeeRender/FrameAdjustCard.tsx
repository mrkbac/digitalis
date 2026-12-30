// SPDX-License-Identifier: MPL-2.0

import { useState } from "react";
import { useTranslation } from "react-i18next";

import { OffsetEditor } from "@digitalis/suite-base/panels/TransformTree/OffsetEditor";
import {
  Autocomplete,
  IconButton,
  Paper,
  TextField,
  Tooltip,
  Typography,
} from "@digitalis/suite-base/ui";
import { iconSize } from "@digitalis/theme";
import { CloseIcon, EditIcon, UndoIcon } from "@digitalis/theme/src/icons";

import classes from "./FrameAdjustCard.module.css";
import type { FrameAdjustment } from "./renderables/FrameAxes";
import {
  AdjustStep,
  convertEulerDegrees,
  FrameOffset,
  RotationConvention,
  Vec3,
} from "./transforms/transformOffsets";

const ZERO: Vec3 = [0, 0, 0];
const IDENTITY = { position: ZERO, rotation: [0, 0, 0, 1] } as const;

type Props = {
  frames: readonly string[];
  frame: string | undefined;
  /** A frame that was tapped but has no parent to move it in */
  rootFrame: string | undefined;
  adjustment: FrameAdjustment | undefined;
  showOriginal: boolean;
  canUndo: boolean;
  step: AdjustStep;
  convention: RotationConvention;
  onFrameChange: (frame: string | undefined) => void;
  onOffsetChange: (offset: FrameOffset | undefined) => void;
  onShowOriginalChange: (change: { showOriginal: boolean }) => void;
  onStepChange: (step: AdjustStep) => void;
  onUndo: () => void;
  onClose: () => void;
};

/** Names the frame being moved in the scene, shows how far it was moved and takes exact values */
export function FrameAdjustCard(props: Props): React.JSX.Element {
  const { t } = useTranslation("threeDee");
  const { frame, rootFrame, adjustment, convention, showOriginal } = props;
  const [isEditorOpen, setIsEditorOpen] = useState(false);
  const { offset, recorded } = adjustment ?? {};

  const row = (
    name: string,
    axes: readonly string[],
    values: Readonly<Vec3>,
    digits: number,
    unit: string,
  ) => (
    <>
      <span className={classes.name}>{name}</span>
      {values.map((value, i) => (
        <span key={i} className={classes.value}>
          <span className={classes.name}>{axes[i]}</span> {/* + 0 turns -0 into 0 */}
          <span className={classes.number}>
            {(Number(value.toFixed(digits)) + 0).toFixed(digits)}
          </span>
        </span>
      ))}
      <span className={classes.name}>{unit}</span>
    </>
  );

  let message: string | undefined;
  if (rootFrame != undefined) {
    message = t("frameAdjustRoot", { frame: rootFrame });
  } else if (frame == undefined) {
    message = t("frameAdjustPickHelp");
  } else if (!recorded) {
    message = t("frameMeasureUnavailable");
  } else if (showOriginal) {
    message = t("frameAdjustOriginalHelp");
  }

  return (
    <Paper className={classes.root} elevation={4} data-testid="frame-adjust">
      <div className={classes.row}>
        <Autocomplete
          size="small"
          fullWidth
          autoHighlight
          options={props.frames}
          value={frame ?? null}
          onChange={(_event, value) => {
            props.onFrameChange(value ?? undefined);
          }}
          renderInput={(params) => (
            <TextField
              {...params}
              variant="standard"
              placeholder={t("frameAdjustFrame")}
              slotProps={{
                ...params.slotProps,
                htmlInput: {
                  ...params.slotProps.htmlInput,
                  "aria-label": t("frameAdjustFrame"),
                },
              }}
            />
          )}
        />
        <Tooltip title={t("undoAdjustment")}>
          {/* span: a disabled button fires no events, so the tooltip needs a wrapper */}
          <span>
            <IconButton
              size="small"
              className={classes.button}
              aria-label={t("undoAdjustment")}
              disabled={!props.canUndo}
              onClick={props.onUndo}
            >
              <UndoIcon style={{ fontSize: iconSize.base }} />
            </IconButton>
          </span>
        </Tooltip>
        <Tooltip title={t("frameAdjustValues")}>
          <IconButton
            size="small"
            className={classes.button}
            aria-label={t("frameAdjustValues")}
            aria-pressed={isEditorOpen}
            disabled={!adjustment}
            onClick={() => {
              setIsEditorOpen((isOpen) => !isOpen);
            }}
          >
            <EditIcon style={{ fontSize: iconSize.base }} />
          </IconButton>
        </Tooltip>
        <Tooltip title={t("frameMeasureClose")}>
          <IconButton
            size="small"
            className={classes.button}
            aria-label={t("frameMeasureClose")}
            onClick={props.onClose}
          >
            <CloseIcon style={{ fontSize: iconSize.base }} />
          </IconButton>
        </Tooltip>
      </div>
      {/* In one place of one size, so the card doesn't change its own while playing */}
      <div className={classes.body}>
        {message != undefined ? (
          <Typography variant="caption" color="textSecondary" role="status">
            {message}
          </Typography>
        ) : (
          adjustment && (
            <div className={classes.values} data-testid="frame-adjust-values">
              {row(t("frameAdjustMoved"), ["x", "y", "z"], offset?.xyz ?? ZERO, 3, "m")}
              {row(
                t("frameAdjustRotated"),
                [t("frameAdjustRoll"), t("frameAdjustPitch"), t("frameAdjustYaw")],
                convertEulerDegrees(offset?.rpy ?? ZERO, "intrinsic", convention),
                2,
                "°",
              )}
            </div>
          )
        )}
      </div>
      {frame != undefined && adjustment && isEditorOpen && (
        <OffsetEditor
          frame={frame}
          parent={adjustment.parent}
          recorded={
            recorded ?? { position: [...IDENTITY.position], rotation: [...IDENTITY.rotation] }
          }
          resultEditable={recorded != undefined}
          canCopy={recorded != undefined}
          offset={offset}
          showOriginal={showOriginal}
          step={props.step}
          convention={convention}
          onChange={props.onOffsetChange}
          onShowOriginalChange={props.onShowOriginalChange}
          onStepChange={props.onStepChange}
        />
      )}
    </Paper>
  );
}
