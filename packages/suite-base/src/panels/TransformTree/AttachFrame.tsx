// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { Autocomplete, Button, TextField } from "@mui/material";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { Popover } from "@digitalis/suite-base/components/BackClosable";

import { useStyles } from "./TransformTree.style";

type Props = {
  /** Frames to suggest as the frame to attach, e.g. roots of disconnected trees */
  suggestions: readonly string[];
  /** Frames to pick the parent from */
  parents: readonly string[];
  /** Whether the recording already gives the frame a parent, which would win over an attachment */
  hasRecordedParent: (frame: string) => boolean;
  onAttach: (frame: string, parent: string) => void;
  /** Attach this frame: the form only asks for the parent */
  frame?: string;
};

/**
 * Attaches a frame the recording gives no parent (e.g. a sensor missing from tf_static) to a
 * parent, so it can be calibrated like a recorded transform.
 */
export function AttachFrame({
  suggestions,
  parents,
  hasRecordedParent,
  onAttach,
  frame: fixedFrame,
}: Props): React.JSX.Element {
  const { classes } = useStyles();
  const { t } = useTranslation("transformTree");
  const [anchor, setAnchor] = useState<HTMLElement | undefined>();
  const [typedFrame, setFrame] = useState("");
  const frame = fixedFrame ?? typedFrame;
  const [parent, setParent] = useState<string | null>(null);

  const trimmed = frame.trim();
  const recorded = trimmed !== "" && hasRecordedParent(trimmed);
  const canAttach = trimmed !== "" && parent != undefined && parent !== trimmed && !recorded;

  return (
    <>
      <Button
        size="small"
        className={classes.attachButton}
        onClick={(event) => {
          setAnchor(event.currentTarget);
        }}
      >
        {fixedFrame != undefined ? t("attach.attach") : t("attach.button")}
      </Button>
      <Popover
        open={anchor != undefined}
        anchorEl={anchor}
        onClose={() => {
          setAnchor(undefined);
        }}
        anchorOrigin={{ vertical: "bottom", horizontal: "right" }}
        transformOrigin={{ vertical: "top", horizontal: "right" }}
      >
        <form
          className={classes.attachForm}
          onSubmit={(event) => {
            event.preventDefault();
            if (canAttach) {
              onAttach(trimmed, parent);
              setAnchor(undefined);
              setFrame("");
            }
          }}
        >
          <span className={classes.attachHelp}>{t("attach.help")}</span>
          {fixedFrame == undefined && (
            <Autocomplete
              freeSolo
              size="small"
              options={suggestions}
              inputValue={frame}
              onInputChange={(_event, value) => {
                setFrame(value);
              }}
              renderInput={(params) => (
                <TextField
                  {...params}
                  autoFocus
                  label={t("attach.frame")}
                  error={recorded}
                  helperText={recorded ? t("attach.hasRecordedParent") : undefined}
                />
              )}
            />
          )}
          <Autocomplete
            size="small"
            options={parents}
            value={parent}
            onChange={(_event, value) => {
              setParent(value);
            }}
            renderInput={(params) => (
              <TextField
                {...params}
                autoFocus={fixedFrame != undefined}
                label={
                  fixedFrame != undefined
                    ? t("attach.parentOf", { frame: fixedFrame })
                    : t("attach.parent")
                }
              />
            )}
          />
          <Button type="submit" variant="contained" size="small" disabled={!canAttach}>
            {t("attach.submit")}
          </Button>
        </form>
      </Popover>
    </>
  );
}
