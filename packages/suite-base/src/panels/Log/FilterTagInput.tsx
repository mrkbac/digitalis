// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { useTranslation } from "react-i18next";

import { Autocomplete, TextField } from "@digitalis/suite-base/ui";
import { iconSize } from "@digitalis/theme";
import { CloseIcon, SearchIcon } from "@digitalis/theme/src/icons";

import classes from "./FilterTagInput.module.css";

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
