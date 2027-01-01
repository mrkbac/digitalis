// SPDX-License-Identifier: MPL-2.0

import cx from "clsx";
import {
  type ComponentPropsWithRef,
  type ElementType,
  type FocusEvent,
  type HTMLAttributes,
  type Key,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  type Ref,
  type SyntheticEvent,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { CloseIcon } from "@digitalis/theme/src/icons";

import { IconButton, type IconButtonProps } from "./Buttons";
import { Chip, type ChipProps } from "./Feedback";
import type { HtmlInputProps } from "./Inputs";
import { ListSubheader } from "./List";
import { Paper, type PaperProps } from "./Paper";
import { Popper } from "./Popover";
import type { DataAttributes } from "./shared";
import "./Autocomplete.css";

/** Why the text changed: typed, set to the text of the value, emptied, or an option was picked. */
export type InputChangeReason = "input" | "reset" | "clear" | "selectOption";

export type AutocompleteOptionState = {
  /** The one that Enter picks. */
  highlighted: boolean;
  index: number;
  inputValue: string;
  selected: boolean;
};

export type AutocompleteOptionProps = HTMLAttributes<HTMLLIElement> & { key: Key };

export type AutocompleteInputParams = {
  disabled: boolean;
  fullWidth: true;
  id: string;
  size: "small" | "medium";
  slotProps: {
    htmlInput: HtmlInputProps;
    input: {
      className: string;
      endAdornment: ReactNode;
      onMouseDown: (event: MouseEvent) => void;
      ref: Ref<HTMLDivElement>;
      startAdornment: ReactNode;
    };
  };
};

type Value<T, Multiple, Clearable, FreeSolo> = Multiple extends true
  ? (T | (FreeSolo extends true ? string : never))[]
  : T | (FreeSolo extends true ? string : never) | (Clearable extends true ? never : null);

export type AutocompleteProps<
  T,
  Multiple extends boolean | undefined = false,
  DisableClearable extends boolean | undefined = false,
  FreeSolo extends boolean | undefined = false,
> = Omit<ComponentPropsWithRef<"div">, "children" | "defaultValue" | "onChange" | "onSelect"> &
  DataAttributes & {
    /** Enter picks the first option without moving to it. */
    autoHighlight?: boolean;
    blurOnSelect?: boolean;
    clearIcon?: ReactNode;
    disableClearable?: DisableClearable;
    disableCloseOnSelect?: boolean;
    disabled?: boolean;
    /** The options to show for a text, in order. By default those that contain it. */
    filterOptions?: (options: T[], state: { inputValue: string }) => T[];
    /** Accepts any text, not only the options. */
    freeSolo?: FreeSolo;
    fullWidth?: boolean;
    getOptionDisabled?: (option: T) => boolean;
    getOptionKey?: (option: T) => string | number;
    getOptionLabel?: (option: T | (FreeSolo extends true ? string : never)) => string;
    /** Options with the same group must follow each other. */
    groupBy?: (option: T) => string;
    handleHomeEndKeys?: boolean;
    inputValue?: string;
    isOptionEqualToValue?: (
      option: T,
      value: T | (FreeSolo extends true ? string : never),
    ) => boolean;
    /** Always shown over the options, such as buttons to filter them. */
    listHeader?: ReactNode;
    loading?: boolean;
    multiple?: Multiple;
    noOptionsText?: ReactNode;
    onChange?: (
      event: SyntheticEvent,
      value: Value<T, Multiple, DisableClearable, FreeSolo>,
    ) => void;
    onClose?: () => void;
    onInputChange?: (
      event: SyntheticEvent | null,
      value: string,
      reason: InputChangeReason,
    ) => void;
    onOpen?: () => void;
    openOnFocus?: boolean;
    options: readonly T[];
    popperClassName?: string;
    readOnly?: boolean;
    renderGroup?: (params: { key: number; group: string; children: ReactNode }) => ReactNode;
    renderInput: (params: AutocompleteInputParams) => ReactNode;
    renderOption?: (
      props: AutocompleteOptionProps,
      option: T,
      state: AutocompleteOptionState,
    ) => ReactNode;
    selectOnFocus?: boolean;
    size?: "small" | "medium";
    slotProps?: {
      chip?: Partial<ChipProps>;
      clearIndicator?: Partial<IconButtonProps>;
      /** `component` gets what `renderOption` returned as an array of children. */
      listbox?: { component?: ElementType };
      paper?: Partial<PaperProps> & DataAttributes;
    };
    value?: Value<T, Multiple, DisableClearable, FreeSolo> | null;
    /** The list may be wider than the field, so that long options fit. */
    wideList?: boolean;
  };

function defaultLabel(option: unknown): string {
  return typeof option === "string"
    ? option
    : ((option as { label?: string } | null)?.label ?? String(option));
}

/** A text field that suggests what to fill in. */
export function Autocomplete<
  T,
  Multiple extends boolean | undefined = false,
  DisableClearable extends boolean | undefined = false,
  FreeSolo extends boolean | undefined = false,
>({
  autoHighlight = false,
  blurOnSelect = false,
  className,
  clearIcon = <CloseIcon fontSize="inherit" />,
  disableClearable,
  disableCloseOnSelect,
  disabled = false,
  filterOptions,
  freeSolo: freeSoloProp,
  fullWidth = false,
  getOptionDisabled,
  getOptionKey,
  getOptionLabel = defaultLabel,
  groupBy,
  handleHomeEndKeys,
  id: idProp,
  inputValue: inputValueProp,
  isOptionEqualToValue = (option, value) => option === value,
  listHeader,
  loading = false,
  multiple: multipleProp,
  noOptionsText = "No options",
  onBlur,
  onChange,
  onClose,
  onInputChange,
  onOpen,
  openOnFocus = false,
  options,
  popperClassName,
  readOnly = false,
  renderGroup,
  renderInput,
  renderOption,
  selectOnFocus,
  size = "medium",
  slotProps,
  value: valueProp,
  wideList = false,
  ...rest
}: AutocompleteProps<T, Multiple, DisableClearable, FreeSolo>): React.JSX.Element {
  type Item = Parameters<typeof getOptionLabel>[0];
  const multiple = multipleProp === true;
  const freeSolo = freeSoloProp === true;
  const ownId = useId();
  const id = idProp ?? ownId;

  const [ownValue, setOwnValue] = useState<unknown>(multiple ? [] : null);
  const value = valueProp === undefined ? ownValue : valueProp;
  const values = (multiple ? value : value == undefined ? [] : [value]) as Item[];
  const valueText = multiple || values[0] == undefined ? "" : getOptionLabel(values[0]);

  const [ownText, setOwnText] = useState(valueText);
  const text = inputValueProp ?? ownText;
  const [isOpen, setIsOpen] = useState(false);
  // Until something is typed, a value in the field doesn't narrow down the options
  const [isTyped, setIsTyped] = useState(false);
  const [isFocused, setIsFocused] = useState(false);
  const [highlighted, setHighlightedIndex] = useState(-1);
  /** To find it again when the options are built anew, which live data does all the time. */
  const highlightedKey = useRef<string | number>(undefined);
  const shownQuery = useRef<string>(undefined);
  const [anchor, setAnchor] = useState<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLElement>(null);
  const selectTextOnClick = useRef(true);
  /** So that only the keyboard scrolls to the option it reaches. */
  const scrollToHighlighted = useRef(false);

  const isPopupOpen = isOpen && !readOnly;
  const isValueShown = !multiple && values.length > 0 && text === valueText;
  const query = isValueShown && !isTyped ? "" : text;
  const shown = useMemo(() => {
    if (!isPopupOpen) {
      return [];
    }
    if (filterOptions) {
      return filterOptions([...options], { inputValue: query });
    }
    const words = query.trim().toLowerCase();
    return options.filter((option) => getOptionLabel(option).toLowerCase().includes(words));
    // The functions are usually new ones at every render
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPopupOpen, options, query]);

  const optionKey = (option: T) => getOptionKey?.(option) ?? getOptionLabel(option);
  const setHighlighted = (index: number) => {
    const option = shown[index];
    highlightedKey.current = option == undefined ? undefined : optionKey(option);
    setHighlightedIndex(index);
  };
  const isSelected = (option: T) => values.some((item) => isOptionEqualToValue(option, item));
  const isDisabled = (option: T) => getOptionDisabled?.(option) ?? false;

  const setText = (event: SyntheticEvent | null, next: string, reason: InputChangeReason) => {
    if (next === text) {
      return;
    }
    setOwnText(next);
    onInputChange?.(event, next, reason);
  };

  // The text follows a new value, but not while someone types
  const previousValue = useRef<unknown>(undefined);
  useEffect(() => {
    const previous = previousValue.current;
    previousValue.current = value;
    const isNew =
      multiple || value == undefined || previous == undefined
        ? value !== previous
        : value !== previous && !isOptionEqualToValue(value as T, previous as Item);
    if (multiple || (!isNew && (isFocused || freeSolo))) {
      return;
    }
    // Without a value of its own, a field keeps the text it was given
    if (isNew && previous === undefined && value == undefined && inputValueProp != undefined) {
      return;
    }
    setText(null, valueText, "reset");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, valueText, isFocused]);

  const open = () => {
    if (isOpen || disabled) {
      return;
    }
    setIsOpen(true);
    setIsTyped(false);
    onOpen?.();
  };
  const close = () => {
    if (isOpen) {
      setIsOpen(false);
      onClose?.();
    }
  };

  // The value is where the keyboard starts, or the first option with autoHighlight
  useLayoutEffect(() => {
    if (!isPopupOpen) {
      shownQuery.current = undefined;
      setHighlighted(-1);
      return;
    }
    const isSameQuery = shownQuery.current === query;
    shownQuery.current = query;
    const kept =
      isSameQuery && highlightedKey.current != undefined
        ? shown.findIndex((option) => optionKey(option) === highlightedKey.current)
        : -1;
    if (kept >= 0) {
      scrollToHighlighted.current = false;
      setHighlighted(kept);
      return;
    }
    const selected = isTyped || multiple ? -1 : shown.findIndex((option) => isSelected(option));
    scrollToHighlighted.current = selected >= 0;
    setHighlighted(
      selected >= 0
        ? selected
        : autoHighlight
          ? shown.findIndex((option) => !isDisabled(option))
          : -1,
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPopupOpen, query, shown]);

  useEffect(() => {
    if (highlighted >= 0 && scrollToHighlighted.current) {
      listRef.current
        ?.querySelector(`[data-option-index="${highlighted}"]`)
        ?.scrollIntoView({ block: "nearest" });
    }
  }, [highlighted, isPopupOpen, anchor]);

  const highlight = (from: number, step: 1 | -1) => {
    scrollToHighlighted.current = true;
    for (let index = from; index >= 0 && index < shown.length; index += step) {
      if (!isDisabled(shown[index]!)) {
        setHighlighted(index);
        return;
      }
    }
    // Past the end is the text field, unless Enter always picks something
    if (autoHighlight && shown.length > 0) {
      const wrapped = step === 1 ? 0 : shown.length - 1;
      if (wrapped !== from && !isDisabled(shown[wrapped]!)) {
        setHighlighted(wrapped);
      }
    } else {
      setHighlighted(-1);
    }
  };

  const setValue = (event: SyntheticEvent, next: unknown) => {
    if (next !== value) {
      setOwnValue(next);
      onChange?.(event, next as Value<T, Multiple, DisableClearable, FreeSolo>);
    }
  };

  const pick = (event: SyntheticEvent, option: Item) => {
    if (multiple) {
      setText(event, "", "selectOption");
      const isIn = values.some((item) => isOptionEqualToValue(option as T, item));
      // Typing a tag again keeps it; picking its option takes it out
      setValue(
        event,
        isIn && !(freeSolo && highlighted < 0)
          ? values.filter((item) => !isOptionEqualToValue(option as T, item))
          : isIn
            ? values
            : [...values, option],
      );
    } else {
      setText(event, getOptionLabel(option), "selectOption");
      setValue(event, option);
    }
    setIsTyped(false);
    if (disableCloseOnSelect !== true) {
      close();
    }
    if (blurOnSelect) {
      inputRef.current?.blur();
    }
  };

  const clear = (event: SyntheticEvent) => {
    setText(event, "", "clear");
    setValue(event, multiple ? [] : null);
  };

  const removeTag = (event: SyntheticEvent, index: number) => {
    setValue(
      event,
      values.filter((_, other) => other !== index),
    );
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.defaultPrevented || event.nativeEvent.isComposing) {
      return;
    }
    const canMoveInList = handleHomeEndKeys ?? !freeSolo;
    switch (event.key) {
      case "ArrowDown":
      case "ArrowUp": {
        event.preventDefault();
        if (!isPopupOpen) {
          open();
          return;
        }
        const isDown = event.key === "ArrowDown";
        highlight(
          isDown ? highlighted + 1 : highlighted < 0 ? shown.length - 1 : highlighted - 1,
          isDown ? 1 : -1,
        );
        return;
      }
      case "PageDown":
      case "PageUp":
        if (isPopupOpen && shown.length > 0) {
          event.preventDefault();
          if (event.key === "PageDown") {
            highlight(Math.min(highlighted + 5, shown.length - 1), -1);
          } else {
            highlight(Math.max(highlighted - 5, 0), 1);
          }
        }
        return;
      case "Home":
      case "End":
        if (isPopupOpen && canMoveInList && shown.length > 0) {
          event.preventDefault();
          highlight(event.key === "Home" ? 0 : shown.length - 1, event.key === "Home" ? 1 : -1);
        }
        return;
      case "Enter":
        if (isPopupOpen && shown[highlighted] != undefined) {
          // Not also the form around it
          event.preventDefault();
          if (!isDisabled(shown[highlighted])) {
            pick(event, shown[highlighted]);
          }
        } else if (freeSolo && text !== "" && !isValueShown) {
          if (multiple) {
            event.preventDefault();
          }
          pick(event, text as Item);
        }
        return;
      case "Escape":
        // Open without anything to show, it doesn't take the key from what is around it
        if (isListShown || isStatusShown) {
          // Not also the dialog around it
          event.preventDefault();
          event.stopPropagation();
          close();
        }
        return;
      case "Backspace":
        if (multiple && !readOnly && text === "" && values.length > 0) {
          removeTag(event, values.length - 1);
        }
        return;
      default:
    }
  };

  const hasPopupIcon = !freeSolo;
  const hasText = multiple ? values.length > 0 : values.length > 0 || (freeSolo && text !== "");
  const hasClearIcon = disableClearable !== true && !disabled && !readOnly && hasText;
  const isListShown = isPopupOpen && shown.length > 0;
  const isStatusShown = isPopupOpen && !isListShown && (loading || !freeSolo);

  const optionNode = (option: T, index: number): ReactNode => {
    const selected = isSelected(option);
    const optionProps: AutocompleteOptionProps = {
      key: optionKey(option),
      id: `${id}-option-${index}`,
      role: "option",
      tabIndex: -1,
      "aria-disabled": isDisabled(option),
      "aria-selected": selected,
      className: cx("ui-Autocomplete-option", index === highlighted && "ui-focused"),
      onClick: (event) => {
        pick(event, option);
      },
      onMouseMove: () => {
        if (index !== highlighted) {
          scrollToHighlighted.current = false;
          setHighlighted(index);
        }
      },
      ...({ "data-option-index": index } as object),
    };
    if (renderOption) {
      return renderOption(optionProps, option, {
        highlighted: index === highlighted,
        index,
        inputValue: text,
        selected,
      });
    }
    const { key, ...props } = optionProps;
    return (
      <li key={key} {...props}>
        {getOptionLabel(option)}
      </li>
    );
  };

  const listContent = (): ReactNode => {
    if (!groupBy) {
      return shown.map(optionNode);
    }
    const groups: { key: number; group: string; children: ReactNode[] }[] = [];
    shown.forEach((option, index) => {
      const group = groupBy(option);
      if (groups.at(-1)?.group !== group) {
        groups.push({ key: index, group, children: [] });
      }
      groups.at(-1)!.children.push(optionNode(option, index));
    });
    // eslint-disable-next-line typescript/promise-function-async -- a ReactNode, never a promise
    return groups.map((params) =>
      renderGroup ? (
        renderGroup(params)
      ) : (
        <li key={params.key}>
          <ListSubheader component="div" disableSticky={false}>
            {params.group}
          </ListSubheader>
          <ul className="ui-Autocomplete-groupUl">{params.children}</ul>
        </li>
      ),
    );
  };

  const Listbox: ElementType = slotProps?.listbox?.component ?? "ul";
  const clearProps = slotProps?.clearIndicator;
  const keepFocus = (event: MouseEvent) => {
    event.preventDefault();
  };
  return (
    <>
      <div
        {...rest}
        className={cx(
          "ui-Autocomplete",
          multiple && "ui-Autocomplete-multiple",
          hasPopupIcon && "ui-Autocomplete-hasPopupIcon",
          hasClearIcon && "ui-Autocomplete-hasClearIcon",
          isFocused && "ui-focused",
          fullWidth && "ui-fullWidth",
          className,
        )}
        onKeyDown={handleKeyDown}
        onBlur={(event: FocusEvent<HTMLDivElement>) => {
          onBlur?.(event);
          if (event.target !== inputRef.current) {
            return;
          }
          if (listRef.current?.contains(event.relatedTarget) === true) {
            inputRef.current.focus();
            return;
          }
          setIsFocused(false);
          selectTextOnClick.current = true;
          if (!freeSolo) {
            setText(event, valueText, "reset");
          }
          close();
        }}
        onMouseDown={(event) => {
          if (
            event.currentTarget.contains(event.target as Node) &&
            event.target !== inputRef.current
          ) {
            event.preventDefault();
          }
        }}
        onClick={(event) => {
          const input = inputRef.current;
          if (!input || !event.currentTarget.contains(event.target as Node)) {
            return;
          }
          input.focus();
          if (
            (selectOnFocus ?? !freeSolo) &&
            selectTextOnClick.current &&
            input.selectionStart === input.selectionEnd
          ) {
            input.select();
          }
          selectTextOnClick.current = false;
        }}
      >
        {renderInput({
          id,
          disabled,
          fullWidth: true,
          size,
          slotProps: {
            input: {
              ref: setAnchor,
              className: "ui-Autocomplete-inputRoot",
              onMouseDown: (event) => {
                if (event.target === event.currentTarget && !isOpen) {
                  open();
                }
              },
              startAdornment:
                multiple && values.length > 0
                  ? values.map((item, index) => (
                      <Chip
                        key={getOptionLabel(item)}
                        label={getOptionLabel(item)}
                        size={size}
                        disabled={disabled}
                        {...slotProps?.chip}
                        tabIndex={-1}
                        className={cx("ui-Autocomplete-tag", slotProps?.chip?.className)}
                        onDelete={
                          readOnly
                            ? undefined
                            : (event) => {
                                removeTag(event, index);
                              }
                        }
                      />
                    ))
                  : undefined,
              endAdornment:
                hasClearIcon || hasPopupIcon ? (
                  <div className="ui-Autocomplete-endAdornment">
                    {hasClearIcon && (
                      <IconButton
                        size="small"
                        tabIndex={-1}
                        aria-label="Clear"
                        title="Clear"
                        {...clearProps}
                        className={cx("ui-Autocomplete-clearIndicator", clearProps?.className)}
                        onClick={clear}
                      >
                        {clearIcon}
                      </IconButton>
                    )}
                    {hasPopupIcon && (
                      <IconButton
                        tabIndex={-1}
                        disabled={disabled}
                        aria-label={isPopupOpen ? "Close" : "Open"}
                        title={isPopupOpen ? "Close" : "Open"}
                        className={cx(
                          "ui-Autocomplete-popupIndicator",
                          isPopupOpen && "ui-Autocomplete-popupIndicatorOpen",
                        )}
                        onClick={() => {
                          if (isOpen) {
                            close();
                          } else {
                            open();
                          }
                        }}
                      >
                        <svg className="ui-SvgIcon" viewBox="0 0 24 24" aria-hidden>
                          <path d="M7 10l5 5 5-5z" />
                        </svg>
                      </IconButton>
                    )}
                  </div>
                ) : undefined,
            },
            htmlInput: {
              ref: inputRef,
              className: "ui-Autocomplete-input",
              disabled,
              readOnly,
              value: text,
              role: "combobox",
              autoComplete: "off",
              autoCapitalize: "none",
              spellCheck: false,
              "aria-autocomplete": "list",
              "aria-controls": isListShown ? `${id}-listbox` : undefined,
              "aria-expanded": isListShown,
              "aria-activedescendant":
                isListShown && highlighted >= 0 ? `${id}-option-${highlighted}` : undefined,
              onFocus: () => {
                setIsFocused(true);
                if (openOnFocus) {
                  open();
                }
              },
              onChange: (event: React.ChangeEvent<HTMLInputElement>) => {
                const next = event.target.value;
                open();
                setIsTyped(true);
                setText(event, next, "input");
                if (next === "" && disableClearable !== true && !multiple) {
                  setValue(event, null);
                }
              },
              onMouseDown: () => {
                if (isOpen && text !== "") {
                  return;
                }
                if (isOpen) {
                  close();
                } else {
                  open();
                }
              },
            },
          },
        })}
      </div>
      <Popper
        open={(isListShown || isStatusShown) && anchor != undefined}
        anchorEl={anchor}
        placement={wideList ? "bottom-start" : "bottom"}
        className={cx(
          "ui-Autocomplete-popper",
          wideList && "ui-Autocomplete-popperWide",
          popperClassName,
        )}
      >
        <Paper
          {...slotProps?.paper}
          className={cx("ui-Autocomplete-paper", slotProps?.paper?.className)}
        >
          {listHeader}
          {isListShown ? (
            <Listbox
              ref={listRef}
              id={`${id}-listbox`}
              role="listbox"
              className="ui-Autocomplete-listbox"
              onMouseDown={keepFocus}
            >
              {listContent()}
            </Listbox>
          ) : (
            <div className="ui-Autocomplete-status" role="presentation" onMouseDown={keepFocus}>
              {loading ? "Loading…" : noOptionsText}
            </div>
          )}
        </Paper>
      </Popper>
    </>
  );
}
