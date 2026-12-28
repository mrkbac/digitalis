// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { PropsWithChildren } from "react";

import classes from "@digitalis/suite-base/components/SearchBar/SearchBar.module.css";
import { IconButton, InputAdornment, TextField, TextFieldProps } from "@digitalis/suite-base/ui";
import { CloseIcon, SearchIcon } from "@digitalis/theme/src/icons";

function SearchBar(
  props: PropsWithChildren<
    TextFieldProps & {
      onClear?: () => void;
      showClearIcon?: boolean;
    }
  >,
): React.JSX.Element {
  const {
    id = "search-bar",
    variant = "filled",
    disabled = false,
    value,
    onChange,
    onClear,
    showClearIcon = false,
    ...rest
  } = props;

  return (
    <div className={classes.filterSearchBar}>
      <TextField
        data-testid="SearchBarComponent"
        id={id}
        variant={variant}
        disabled={disabled}
        value={value}
        onChange={onChange}
        fullWidth
        slotProps={{
          ...rest.slotProps,
          input: {
            startAdornment: (
              <InputAdornment className={classes.filterStartAdornment} position="start">
                <SearchIcon fontSize="small" data-testid="SearchIcon" />
              </InputAdornment>
            ),
            endAdornment: showClearIcon && (
              <InputAdornment position="end">
                <IconButton size="small" title="Clear" onClick={onClear} edge="end">
                  <CloseIcon fontSize="small" data-testid="CloseIcon" />
                </IconButton>
              </InputAdornment>
            ),
          },
        }}
        {...rest}
      />
    </div>
  );
}

export default SearchBar;
