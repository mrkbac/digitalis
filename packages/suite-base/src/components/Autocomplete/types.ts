// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { TextFieldProps } from "@digitalis/suite-base/ui";

export type AutocompleteProps = {
  /** Accessible name of the input */
  ariaLabel?: string;
  className?: string;
  disabled?: boolean;
  filterText?: string;
  hasError?: boolean;
  /** Why the value is invalid, shown on hover */
  errorText?: string;
  /** What to know about a value that is not invalid, shown on hover; ignored with an error */
  warningText?: string;
  /**
   * Fixes the whole value. Offered first in the list; picking it calls `onChange` with `value` and
   * `onSelectCorrection`. If it is certain, Enter picks it, and it replaces `item`, the one of
   * `items` that does the same. Otherwise it is only offered if that is not in the list.
   */
  correction?: { value: string; item?: string; label: React.ReactNode; isCertain: boolean };
  items: readonly string[];
  onBeforeInput?: React.InputEventHandler<HTMLInputElement>;
  onChange?: (event: React.SyntheticEvent, text: string) => void;
  onSelect: (value: string, autocomplete: IAutocomplete) => void;
  onSelectCorrection?: (autocomplete: IAutocomplete) => void;
  placeholder?: string;
  readOnly?: boolean;
  /** Draws an item in the list, e.g. with colored topic names; defaults to its plain text. */
  renderItem?: AutocompleteItemRenderer;
  /**
   * Draws the value in the input in color. It must keep every character and its width; undefined
   * leaves the text as it is.
   */
  renderValue?: (value: string) => React.ReactNode;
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
