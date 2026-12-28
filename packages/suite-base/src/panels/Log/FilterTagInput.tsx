// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { TextField, inputBaseClasses } from "@mui/material";
import Autocomplete, { autocompleteClasses } from "@mui/material/Autocomplete";
import { useTranslation } from "react-i18next";
import { makeStyles } from "tss-react/mui";

import { controlHeight, iconSize, radius } from "@digitalis/theme";
import { CloseIcon, SearchIcon } from "@digitalis/theme/src/icons";

const useStyles = makeStyles()((theme) => ({
  // The same field as FilterField, which can't hold tags
  input: {
    [`.${inputBaseClasses.root}`]: {
      minHeight: controlHeight.dense,
      borderRadius: radius.control,
      backgroundColor: theme.palette.action.hover,

      [`&.${inputBaseClasses.focused}`]: {
        boxShadow: `inset 0 0 0 1px ${theme.palette.primary.main}`,
      },
      [`&.${inputBaseClasses.error}`]: {
        boxShadow: `inset 0 0 0 1px ${theme.palette.error.main}`,
      },
      "@media (pointer: coarse)": { minHeight: controlHeight.touch },
    },
    [`.${inputBaseClasses.root}.${inputBaseClasses.sizeSmall}.${inputBaseClasses.adornedStart}`]: {
      padding: theme.spacing(0.25, 0.5),
      gap: theme.spacing(0.25),

      [`.${inputBaseClasses.root}.${inputBaseClasses.sizeSmall} .MuiInputBase-input`]: {
        padding: theme.spacing(0.5, 0.5),
      },
    },
  },
  icon: { color: theme.palette.text.secondary, marginLeft: theme.spacing(0.25) },
  chip: {
    [`&.${autocompleteClasses.tag}`]: {
      margin: 0,
    },
  },
}));

export function FilterTagInput({
  items,
  suggestions,
  onChange,
  error,
}: {
  items: string[];
  suggestions: readonly string[];
  onChange: (items: string[]) => void;
  /** Shown as a tooltip and error outline, e.g. for invalid regular expressions */
  error?: string;
}): React.JSX.Element {
  const { classes } = useStyles();
  const { t } = useTranslation("log");

  return (
    <Autocomplete
      value={items}
      multiple
      onChange={(_event, value) => {
        onChange(value);
      }}
      id="tags-filled"
      options={suggestions}
      freeSolo
      fullWidth
      slotProps={{
        chip: {
          className: classes.chip,
          variant: "filled",
          size: "small",
          deleteIcon: <CloseIcon style={{ fontSize: iconSize.small }} />,
        },
      }}
      renderInput={(params) => (
        <TextField
          {...params}
          size="small"
          variant="standard"
          className={classes.input}
          placeholder={t("searchPlaceholder")}
          error={error != undefined}
          title={error}
          slotProps={{
            ...params.slotProps,
            input: {
              ...params.slotProps.input,
              disableUnderline: true,
              startAdornment: (
                <>
                  <SearchIcon fontSize="small" className={classes.icon} />
                  {params.slotProps.input.startAdornment}
                </>
              ),
            },
          }}
        />
      )}
    />
  );
}
