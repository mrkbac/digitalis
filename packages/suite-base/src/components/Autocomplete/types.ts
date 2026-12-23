// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { TextFieldProps } from "@mui/material";

export type AutocompleteProps = {
  className?: string;
  disabled?: boolean;
  filterText?: string;
  hasError?: boolean;
  /** Why the value is invalid, shown on hover */
  errorText?: string;
  /** What to know about a value that is not invalid, shown on hover; ignored with an error */
  warningText?: string;
  items: readonly string[];
  onChange?: (event: React.SyntheticEvent, text: string) => void;
  onSelect: (value: string, autocomplete: IAutocomplete) => void;
  placeholder?: string;
  readOnly?: boolean;
  /** Draws an item in the list, e.g. with colored topic names; defaults to its plain text. */
  renderItem?: AutocompleteItemRenderer;
  value?: string;
  variant?: TextFieldProps["variant"];
};

/** `indices` are the code point positions of the item that match the filter text. */
export type AutocompleteItemRenderer = (
  item: string,
  indices: ReadonlySet<number>,
) => React.ReactNode;

export interface IAutocomplete {
  setSelectionRange(selectionStart: number, selectionEnd: number): void;
  focus(): void;
  blur(): void;
}
