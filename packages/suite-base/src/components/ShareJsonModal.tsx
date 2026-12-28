// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { useCallback, useMemo, useState } from "react";

import { Dialog } from "@digitalis/suite-base/components/BackClosable";
import CopyButton from "@digitalis/suite-base/components/CopyButton";
import HoverableIconButton from "@digitalis/suite-base/components/HoverableIconButton";
import Stack from "@digitalis/suite-base/components/Stack";
import {
  Button,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  TextField,
} from "@digitalis/suite-base/ui";
import { downloadTextFile } from "@digitalis/suite-base/util/download";
import { isPlainObject } from "@digitalis/suite-base/util/layout";
import { toError } from "@digitalis/suite-base/util/toError";
import { CloseIcon, DeleteIcon, DownloadIcon } from "@digitalis/theme/src/icons";

import classes from "./ShareJsonModal.module.css";

export type ShareJsonModalProps = {
  onRequestClose: () => void;
  onChange: (value: Record<string, unknown>) => void;
  initialValue: unknown;
  title: string;
};

export function ShareJsonModal({
  initialValue = {},
  onChange,
  onRequestClose,
  title,
}: ShareJsonModalProps): React.JSX.Element {
  const [value, setValue] = useState(JSON.stringify(initialValue, undefined, 2) ?? "");

  const { decodedValue, error } = useMemo(() => {
    try {
      const parsed: unknown = JSON.parse(value === "" ? "{}" : value);
      return isPlainObject(parsed)
        ? { decodedValue: parsed, error: undefined }
        : { decodedValue: undefined, error: new Error("Expected a JSON object") };
    } catch (err: unknown) {
      return { decodedValue: undefined, error: toError(err) };
    }
  }, [value]);

  const handleSubmit = useCallback(() => {
    if (decodedValue == undefined) {
      return;
    }
    onChange(decodedValue);
    onRequestClose();
  }, [decodedValue, onChange, onRequestClose]);

  const handleDownload = useCallback(() => {
    downloadTextFile(value, "layout.json");
  }, [value]);

  const getText = useCallback(() => value, [value]);

  return (
    <Dialog open onClose={onRequestClose} maxWidth="sm" fullWidth>
      <DialogTitle className={classes.dialogTitle}>
        {title}
        <IconButton onClick={onRequestClose} edge="end">
          <CloseIcon />
        </IconButton>
      </DialogTitle>
      <DialogContent>
        <TextField
          className={classes.textarea}
          fullWidth
          multiline
          rows={10}
          value={value}
          onChange={(event) => {
            setValue(event.target.value);
          }}
          autoFocus
          error={error != undefined}
          helperText={
            error ? "The JSON provided is invalid." : " " // pass whitespace to prevent height from jumping
          }
          slotProps={{
            htmlInput: { "data-testid": "share-json-input" },
          }}
          spellCheck={false}
        />
      </DialogContent>
      <DialogActions>
        <Stack direction="row" gap={1}>
          <IconButton onClick={handleDownload} title="Download" aria-label="Download">
            <DownloadIcon fontSize="small" />
          </IconButton>
          <CopyButton color="inherit" getText={getText} />
          <HoverableIconButton
            activeColor="error"
            onClick={() => {
              setValue("{}");
            }}
            title="Clear"
            aria-label="Clear"
            icon={<DeleteIcon fontSize="small" />}
          />
        </Stack>

        <Stack flex="auto" />

        <Button disabled={error != undefined} variant="contained" onClick={handleSubmit}>
          Apply
        </Button>
      </DialogActions>
    </Dialog>
  );
}
