// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import cx from "clsx";
import { useCallback, MouseEvent, useState } from "react";

import { Popover } from "@digitalis/suite-base/components/BackClosable";
import Stack from "@digitalis/suite-base/components/Stack";
import { IconButton, TextField, Tooltip } from "@digitalis/suite-base/ui";
import { CloseIcon } from "@digitalis/theme/src/icons";

import { ColorPickerControl, useColorPickerControl } from "./ColorPickerControl";
import classes from "./ColorPickerInput.module.css";
import { ColorSwatch } from "./ColorSwatch";

type ColorPickerInputProps = {
  alphaType: "none" | "alpha";
  disabled?: boolean;
  value: undefined | string;
  onChange: (value: undefined | string) => void;
  placeholder?: string;
  readOnly?: boolean;
  hideClearButton?: boolean;
  /** Names the input for a screen reader */
  label?: string;
  /** `$` or `=` is typed or pasted, which no color has */
  onStartExpression?: (text: string) => void;
};

export function ColorPickerInput(props: ColorPickerInputProps): React.JSX.Element {
  const { alphaType, disabled, onChange, readOnly, hideClearButton, onStartExpression, value } =
    props;

  const {
    swatchColor,
    displayValue,
    updatePrefixedColor,
    editedValueIsInvalid,
    editedValue,
    updateEditedValue,
    onInputBlur,
  } = useColorPickerControl({
    alphaType,
    onChange,
    value,
  });

  const [anchorElement, setAnchorElement] = useState<undefined | HTMLDivElement>(undefined);

  const handleClick = useCallback((event: MouseEvent<HTMLDivElement>) => {
    setAnchorElement(event.currentTarget);
  }, []);

  const handleClose = useCallback(() => {
    setAnchorElement(undefined);
  }, []);

  const clearValue = useCallback(() => {
    onChange(undefined);
  }, [onChange]);

  const open = Boolean(anchorElement);

  const shouldHideClearButton = (displayValue ?? "") === "" || (hideClearButton ?? false);
  return (
    <Stack
      className={cx(classes.root, (disabled === true || readOnly === true) && classes.rootDisabled)}
    >
      <TextField
        data-testid="ColorPickerInput"
        className={classes.textField}
        fullWidth
        disabled={disabled}
        placeholder={props.placeholder}
        size="small"
        variant="filled"
        value={editedValue ? `#${editedValue.replace("#", "")}` : editedValue}
        onKeyDown={(event) => event.key === "Enter" && handleClose}
        onChange={(event) => {
          const text = event.target.value;
          if (onStartExpression && /[$=]/.test(text)) {
            onStartExpression(text.replace(/^#/, ""));
          } else {
            updateEditedValue(text);
          }
        }}
        onBlur={onInputBlur}
        slotProps={{
          htmlInput: { "aria-label": props.label },
          input: {
            onFocus: (event) => {
              event.target.select();
            },
            // readOnly: true,
            startAdornment: (
              <ColorSwatch
                className={classes.colorSwatch}
                color={swatchColor}
                onClick={handleClick}
                size="small"
              />
            ),
            endAdornment: !shouldHideClearButton && (
              <Tooltip title="Reset to default">
                <IconButton
                  size="small"
                  className={classes.iconButton}
                  onClick={clearValue}
                  disabled={disabled}
                >
                  <CloseIcon fontSize="inherit" />
                </IconButton>
              </Tooltip>
            ),
          },
        }}
      />
      <Popover
        open={open}
        anchorEl={anchorElement}
        onClose={handleClose}
        anchorOrigin={{
          vertical: "bottom",
          horizontal: "left",
        }}
        transformOrigin={{
          vertical: "top",
          horizontal: "center",
        }}
      >
        <ColorPickerControl
          alphaType={alphaType}
          onChange={onChange}
          onEnterKey={handleClose}
          swatchColor={swatchColor}
          updatePrefixedColor={updatePrefixedColor}
          editedValueIsInvalid={editedValueIsInvalid}
          editedValue={editedValue}
          updateEditedValue={updateEditedValue}
          onInputBlur={onInputBlur}
        />
      </Popover>
    </Stack>
  );
}
