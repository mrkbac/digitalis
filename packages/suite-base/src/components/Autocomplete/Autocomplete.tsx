// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/
//
// This file incorporates work covered by the following copyright and
// permission notice:
//
//   Copyright 2018-2021 Cruise LLC
//
//   This source code is licensed under the Apache License, Version 2.0,
//   found at http://www.apache.org/licenses/LICENSE-2.0
//   You may not use this file except in compliance with the License.

import cx from "clsx";
import { Fzf, FzfResultItem } from "fzf";
import * as React from "react";
import { SyntheticEvent, useCallback, useImperativeHandle, useMemo, useRef, useState } from "react";

import classes from "@digitalis/suite-base/components/Autocomplete/Autocomplete.module.css";
import {
  EMPTY_SET,
  FAST_FIND_ITEM_CUTOFF,
  MAX_FZF_MATCHES,
} from "@digitalis/suite-base/components/Autocomplete/constants";
import {
  AutocompleteProps,
  IAutocomplete,
} from "@digitalis/suite-base/components/Autocomplete/types";
import { Autocomplete as UiAutocomplete, TextField } from "@digitalis/suite-base/ui";

import { HighlightedInput } from "./HighlightedInput";
import { ListboxAdapterChild, VirtualListboxAdapter } from "./VirtualListboxAdapter";

function itemToFzfResult<T>(item: T): FzfResultItem<T> {
  return {
    item,
    score: 0,
    positions: EMPTY_SET,
    start: 0,
    end: 0,
  };
}

// The items are filtered by fzf already.
const filterOptions = (options: FzfResultItem[]) => options;

const getOptionLabel = (item: string | FzfResultItem) =>
  typeof item === "string" ? item : item.item;

/**
 * <Autocomplete> is our Autocomplete component with support
 * for things like multiple autocompletes that seamlessly transition into each
 * other, e.g. when building more complex strings like in the Plot panel.
 */
export function Autocomplete(
  props: AutocompleteProps & { ref?: React.Ref<IAutocomplete> },
): React.JSX.Element {
  const { ref } = props;
  const inputRef = useRef<HTMLInputElement>(null);

  const [stateValue, setValue] = useState<string | undefined>(undefined);

  const {
    className,
    value = stateValue,
    correction,
    disabled,
    filterText = value ?? "",
    items,
    onChange: onChangeCallback,
    onSelect: onSelectCallback,
    onSelectCorrection,
    placeholder,
    readOnly,
    renderItem,
    renderValue,
    variant = "filled",
  }: AutocompleteProps = props;

  const fzfUnfiltered = useMemo(() => {
    return items.map((item) => itemToFzfResult(item));
  }, [items]);

  const fzf = useMemo(() => {
    return new Fzf(items, {
      // v1 algorithm is significantly faster on long lists of items.
      fuzzy: items.length > FAST_FIND_ITEM_CUTOFF ? "v1" : "v2",
      limit: MAX_FZF_MATCHES,
    });
  }, [items]);

  const matches = useMemo(() => {
    return filterText ? fzf.find(filterText) : fzfUnfiltered;
  }, [filterText, fzf, fzfUnfiltered]);

  const correctedValue = correction?.value;
  const correctedItem = correction?.item;
  const isCertain = correction?.isCertain === true;
  const correctionOption = useMemo(
    () =>
      correctedValue == undefined ||
      (!isCertain && matches.some(({ item }) => item === correctedItem))
        ? undefined
        : itemToFzfResult(correctedValue),
    [correctedValue, correctedItem, isCertain, matches],
  );
  const autocompleteItems = useMemo(
    () =>
      correctionOption
        ? [correctionOption, ...matches.filter(({ item }) => item !== correctedItem)]
        : matches,
    [correctionOption, correctedItem, matches],
  );

  const hasError = props.hasError ?? (matches.length === 0 && value?.length !== 0);

  const setSelectionRange = useCallback((selectionStart: number, selectionEnd: number): void => {
    inputRef.current?.focus();
    inputRef.current?.setSelectionRange(selectionStart, selectionEnd);
  }, []);

  const focus = useCallback(() => {
    inputRef.current?.focus();
  }, []);

  const blur = useCallback(() => {
    inputRef.current?.blur();
  }, []);

  // Give callers an opportunity to control autocomplete
  useImperativeHandle(ref, () => ({ setSelectionRange, focus, blur }), [
    setSelectionRange,
    focus,
    blur,
  ]);

  const onChange = useCallback(
    (_event: null | React.SyntheticEvent, newValue: string): void => {
      if (onChangeCallback) {
        if (_event) {
          onChangeCallback(_event, newValue);
        }
      } else {
        setValue(newValue);
      }
    },
    [onChangeCallback],
  );

  // To allow multiple completions in sequence, it's up to the parent component
  // to manually blur the input to finish a completion.
  const onSelect = useCallback(
    (_event: SyntheticEvent, selectedValue: null | string | FzfResultItem): void => {
      if (selectedValue != undefined && typeof selectedValue !== "string") {
        setValue(undefined);
        const autocomplete = { setSelectionRange, focus, blur };
        if (selectedValue === correctionOption) {
          onSelectCorrection?.(autocomplete);
        } else {
          onSelectCallback(selectedValue.item, autocomplete);
        }
      }
    },
    [onSelectCallback, onSelectCorrection, correctionOption, blur, focus, setSelectionRange],
  );

  return (
    <UiAutocomplete
      className={cx(className, classes.root)}
      getOptionLabel={getOptionLabel}
      autoHighlight={isCertain}
      disableCloseOnSelect
      disabled={disabled}
      freeSolo
      fullWidth
      slotProps={{
        paper: { elevation: 8 },
        listbox: {
          component: VirtualListboxAdapter,
        },
      }}
      // Shows long topic paths, which don't fit in the field
      wideList
      filterOptions={filterOptions}
      onChange={onSelect}
      onInputChange={onChange}
      openOnFocus
      options={autocompleteItems}
      readOnly={readOnly}
      renderInput={(params) => (
        <TextField
          {...params}
          slotProps={{
            ...params.slotProps,
            ...(renderValue && {
              input: { ...params.slotProps.input, inputComponent: HighlightedInput },
            }),
            htmlInput: {
              ...params.slotProps.htmlInput,
              onBeforeInput: props.onBeforeInput,
              ...(props.ariaLabel != undefined && { "aria-label": props.ariaLabel }),
              "aria-invalid": hasError,
              "aria-description": hasError ? props.errorText : props.warningText,
              ...(renderValue && { renderValue }),
            },
          }}
          variant={variant}
          inputRef={inputRef}
          data-testid="autocomplete-textfield"
          placeholder={placeholder}
          className={cx(
            // `renderValue` marks the wrong part itself, but is not used while disabled
            hasError && (renderValue == undefined || disabled === true) && classes.inputError,
            !hasError && props.warningText != undefined && classes.inputWarning,
          )}
          title={hasError ? props.errorText : props.warningText}
          size="small"
        />
      )}
      renderOption={(optProps, option: FzfResultItem, state): React.ReactNode => {
        // The return values of renderOption are passed as the _child_ argument to the ListboxComponent.
        // Our VirtualListboxAdapter expects a tuple for each item in the list and will itself manage
        // when and which items to render using virtualization.
        //
        // The final as ReactNode cast is to appease the expected return type of renderOption because
        // it does not understand that our ListboxAdapter needs a tuple and not a ReactNode
        return [
          optProps,
          option,
          state,
          renderItem,
          option === correctionOption ? correction?.label : undefined,
        ] satisfies ListboxAdapterChild as React.ReactNode;
      }}
      size="small"
      value={value ?? null}
    />
  );
}
