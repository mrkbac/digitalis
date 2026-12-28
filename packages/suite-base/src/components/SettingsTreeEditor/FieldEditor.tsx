// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import CancelIcon from "@mui/icons-material/Cancel";
import ErrorIcon from "@mui/icons-material/Error";
import SearchIcon from "@mui/icons-material/Search";
import WarningIcon from "@mui/icons-material/Warning";
import {
  Autocomplete,
  InputAdornment,
  ListSubheader,
  MenuItem,
  Select,
  Slider,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Tooltip,
  Typography,
  useMediaQuery,
} from "@mui/material";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { Immutable, SettingsTreeFieldVec2, SettingsTreeFieldVec3 } from "@digitalis/suite";
import { HighlightedInput } from "@digitalis/suite-base/components/Autocomplete/HighlightedInput";
import { InfoTooltip } from "@digitalis/suite-base/components/InfoTooltip";
import MessagePathInput from "@digitalis/suite-base/components/MessagePathSyntax/MessagePathInput";
import { useStyles } from "@digitalis/suite-base/components/SettingsTreeEditor/FieldEditor.style";
import { LegendControls } from "@digitalis/suite-base/components/SettingsTreeEditor/inputs/LegendControls";
import {
  EditorSettingsTreeAction,
  EditorSettingsTreeField,
  EditorSettingsTreeFieldCustomSelect,
  FieldEditorProps,
} from "@digitalis/suite-base/components/SettingsTreeEditor/types";
import Stack from "@digitalis/suite-base/components/Stack";
import { TopicName } from "@digitalis/suite-base/components/TopicName";
import { useBackCloses } from "@digitalis/suite-base/hooks/useNarrowWindow";
import { randomUUID } from "@digitalis/suite-base/util/randomUUID";

import { ColorGradientInput, ColorPickerInput, NumberInput, VecInput } from "./inputs";
import {
  scrollSettingsRowIntoView,
  useHighlightStyles,
  useIsHighlighted,
} from "./settingsHighlight";
import { useTopicPreviews } from "./useTopicPreviews";

/** Used to allow both undefined and empty string in select inputs. */
const UNDEFINED_SENTINEL_VALUE = randomUUID();
/** Used to avoid MUI errors when an invalid option is selected */
const INVALID_SENTINEL_VALUE = randomUUID();

/** Text that reads as a topic; the items of an autocomplete field can also be schemas or frames. */
function renderTopicText(text: string): React.JSX.Element | undefined {
  return text.startsWith("/") ? <TopicName name={text} /> : undefined;
}

type SelectOption = EditorSettingsTreeFieldCustomSelect["options"][number];

/** A topic's message rate, e.g. "30 Hz" or "0.5 Hz". */
function formatRate(hz: number): string {
  return `${hz >= 10 ? Math.round(hz) : Number(hz.toPrecision(2))} Hz`;
}

/** Whether every word of the query is in the label, in any order and case. */
function matchesQuery(label: string, words: readonly string[]): boolean {
  const lower = label.toLowerCase();
  return words.every((word) => lower.includes(word));
}

/**
 * Searchable topic select that also commits typed text (Enter or blur), e.g. a topic not yet
 * published. Its list shows whole topic names with each segment colored by name.
 */
function CustomValueSelect({
  actionHandler,
  field,
  path,
}: {
  actionHandler: (action: EditorSettingsTreeAction) => void;
  field: Immutable<
    EditorSettingsTreeFieldCustomSelect &
      Pick<EditorSettingsTreeField, "disabled" | "label" | "readonly">
  >;
  path: readonly string[];
}): React.JSX.Element {
  const { classes, cx } = useStyles();
  const rootRef = useRef<HTMLDivElement>(null);
  const [isOpen, setIsOpen] = useState(false);
  const topics = field.options.flatMap((option) =>
    option.value != undefined ? [option.value] : [],
  );
  const { rates, imageTopics, thumbnails } = useTopicPreviews({ topics, isOpen });
  const foundOption = field.options.find((option) => option.value === field.value);
  const selectedOption = useMemo(
    () => foundOption,
    // eslint-disable-next-line react-hooks/exhaustive-deps -- options are rebuilt on every tree update; a new `value` object makes MUI scroll the open list back to it
    [foundOption?.value, foundOption?.label, foundOption?.disabled],
  );

  // A long topic shows its end, which tells similar topics apart, while the field isn't focused
  const showInputEnd = useCallback(() => {
    const input = rootRef.current?.querySelector("input");
    if (input && input !== document.activeElement) {
      input.scrollLeft = input.scrollWidth;
    }
  }, []);
  useEffect(showInputEnd, [showInputEnd, field.value]);

  // Topics are colored like in the list, but not a label like "None" or a search like "rear comp"
  const renderText = (text: string) => {
    const option = field.options.find(({ label }) => label === text);
    const isTopic = option
      ? option.value === option.label
      : text === field.value || text.startsWith("/");
    return isTopic ? <TopicName name={text} /> : undefined;
  };

  const commit = (value: string | undefined) => {
    if (value !== field.value) {
      actionHandler({ action: "update", payload: { path, input: "select", value } });
    }
  };
  // Typed text matching an option's label means that option (e.g. "None" -> undefined).
  const commitText = (text: string) => {
    const trimmed = text.trim();
    const match = field.options.find((option) => option.label.trim() === trimmed);
    commit(match ? match.value : trimmed === "" ? undefined : trimmed);
  };

  return (
    <Autocomplete<Immutable<SelectOption>, false, false, true>
      ref={rootRef}
      data-testid="FieldEditor-CustomValueSelect"
      className={cx(classes.autocomplete, classes.topicField)}
      size="small"
      freeSolo
      selectOnFocus
      handleHomeEndKeys
      disabled={field.disabled}
      readOnly={field.readonly}
      value={selectedOption ?? (typeof field.value === "string" ? field.value : null)}
      options={field.options}
      getOptionLabel={(option) => (typeof option === "string" ? option : option.label)}
      getOptionDisabled={(option) => option.disabled === true}
      isOptionEqualToValue={(option, value) =>
        typeof value !== "string" && option.value === value.value
      }
      // Every word of the query, anywhere in the topic, e.g. "rear comp"
      filterOptions={(options, { inputValue }) => {
        const words = inputValue.trim().toLowerCase().split(/\s+/).filter(Boolean);
        return options.filter((option) => matchesQuery(option.label, words));
      }}
      onOpen={() => {
        setIsOpen(true);
      }}
      onClose={() => {
        setIsOpen(false);
      }}
      renderOption={({ key, ...props }, option) => {
        const thumbnail = option.value != undefined ? thumbnails.get(option.value) : undefined;
        const rate = option.value != undefined ? rates.get(option.value) : undefined;
        return (
          <li key={key} {...props} className={cx(props.className, classes.topicOption)}>
            {thumbnail != undefined ? (
              <img className={classes.topicThumbnail} src={thumbnail} alt="" />
            ) : (
              option.value != undefined &&
              imageTopics.has(option.value) && <span className={classes.topicThumbnail} />
            )}
            <span className={classes.selectOption}>
              {option.value === option.label ? <TopicName name={option.label} /> : option.label}
            </span>
            {rate != undefined && <span className={classes.topicRate}>{formatRate(rate)}</span>}
          </li>
        );
      }}
      slotProps={{
        clearIndicator: { size: "small", className: classes.clearIndicator },
        // The list may be wider than the field, so whole topic names fit
        popper: {
          placement: "bottom-start",
          className: classes.topicPopper,
          style: { width: "max-content" },
          modifiers: [
            {
              name: "minWidthOfField",
              enabled: true,
              phase: "beforeWrite",
              requires: ["computeStyles"],
              fn: ({ state }) => {
                state.styles.popper!.minWidth = `${state.rects.reference.width}px`;
              },
            },
          ],
        },
      }}
      clearIcon={<CancelIcon fontSize="small" />}
      renderInput={(params) => (
        <TextField
          {...params}
          slotProps={{
            ...params.slotProps,
            input: { ...params.slotProps.input, inputComponent: HighlightedInput },
            htmlInput: {
              ...params.slotProps.htmlInput,
              "aria-label": field.label,
              renderValue: renderText,
            },
          }}
          variant="filled"
          size="small"
        />
      )}
      onChange={(_event, value) => {
        if (typeof value === "string") {
          commitText(value);
        } else {
          commit(value?.value);
        }
      }}
      onBlur={(event) => {
        commitText((event.target as HTMLInputElement).value);
        requestAnimationFrame(showInputEnd);
      }}
    />
  );
}

type SelectFieldOption = Immutable<{
  label: string;
  value: undefined | string | number;
  disabled?: boolean;
}>;

/**
 * The search at the top of a Select's list. Select gives each child an option's role and click
 * handler; this takes none of them, so a tap into the search selects nothing.
 */
function SelectSearchHeader({
  className,
  children,
}: {
  className: string;
  children: React.ReactNode;
}): React.JSX.Element {
  return (
    <ListSubheader className={className} role="presentation">
      {children}
    </ListSubheader>
  );
}

/** A list this long gets a search field, e.g. the topics of a single-topic panel. */
const SEARCH_MIN_OPTIONS = 8;

/**
 * A dropdown of fixed options. A long list gets a search field at its top, and a touch screen gets
 * rows tall enough to tap.
 */
function SelectField({
  actionHandler,
  field,
  path,
}: {
  actionHandler: (action: EditorSettingsTreeAction) => void;
  field: Immutable<Extract<EditorSettingsTreeField, { input: "select" }>>;
  path: readonly string[];
}): React.JSX.Element {
  const { classes, cx } = useStyles();
  const { t } = useTranslation("settingsEditor");
  // A phone opens the list to scroll it; its keyboard comes up only when the search is tapped
  const coarse = useMediaQuery("(pointer: coarse)", { noSsr: true });
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");

  // One type for the string and the number options
  const options: readonly SelectFieldOption[] = field.options;
  const selectedOption = options.find((option) => option.value === field.value);

  const isEmpty = options.length === 0;
  let selectValue = field.value;
  if (selectedOption) {
    // We can't pass value={undefined} or we get a React error "A component is changing an
    // uncontrolled input to be controlled" when changing the value to be non-undefined.
    selectValue ??= UNDEFINED_SENTINEL_VALUE;
  } else {
    selectValue = INVALID_SENTINEL_VALUE;
  }

  const searchable = options.length >= SEARCH_MIN_OPTIONS;
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const shown =
    words.length === 0 ? options : options.filter((option) => matchesQuery(option.label, words));

  const commit = (value: unknown) => {
    actionHandler({
      action: "update",
      payload: {
        path,
        input: "select",
        value:
          value === UNDEFINED_SENTINEL_VALUE ? undefined : (value as undefined | string | string[]),
      },
    });
  };
  const close = () => {
    setOpen(false);
    setQuery("");
  };

  useBackCloses({ open, onClose: close });

  const hasError = !selectedOption && (!isEmpty || field.value != undefined);
  return (
    <Select
      className={cx({ [classes.error]: hasError })}
      size="small"
      displayEmpty
      fullWidth
      disabled={field.disabled}
      data-testid="FieldEditor-Select"
      SelectDisplayProps={{ "aria-label": field.label }}
      readOnly={field.readonly}
      variant="filled"
      value={selectValue}
      open={open}
      onOpen={() => {
        setOpen(true);
      }}
      onClose={close}
      renderValue={(_value) => {
        // Use field.value rather than the passed-in value so we can render the value even when
        // it was not present in the list of options.
        const value = field.value;
        return selectedOption?.label.trim() ?? value;
      }}
      onChange={(event) => {
        commit(event.target.value);
      }}
      MenuProps={{
        // With a mouse the search takes the focus, so typing filters at once
        autoFocus: !searchable || coarse,
        slotProps: {
          list: { dense: !coarse },
          paper: { className: classes.selectMenu },
        },
      }}
    >
      {searchable && (
        <SelectSearchHeader className={classes.selectSearch}>
          <TextField
            size="small"
            fullWidth
            autoFocus={!coarse}
            placeholder={t("searchOptions")}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                // Enter picks the first match
                event.preventDefault();
                const first = shown.find((option) => option.disabled !== true);
                if (first) {
                  commit(first.value ?? UNDEFINED_SENTINEL_VALUE);
                  close();
                }
              } else if (
                event.key !== "Escape" &&
                event.key !== "ArrowDown" &&
                event.key !== "ArrowUp"
              ) {
                // The list would jump to an option starting with the typed letter
                event.stopPropagation();
              }
            }}
            slotProps={{
              input: {
                startAdornment: (
                  <InputAdornment position="start">
                    <SearchIcon fontSize="small" />
                  </InputAdornment>
                ),
              },
            }}
          />
        </SelectSearchHeader>
      )}
      {shown.map(({ label, value = UNDEFINED_SENTINEL_VALUE, disabled }) => (
        <MenuItem key={value} value={value} disabled={disabled} className={classes.selectOption}>
          {label}
        </MenuItem>
      ))}
      {/* The selected option stays an item while the search hides it, so the field still shows it */}
      {selectedOption && !shown.includes(selectedOption) && (
        <MenuItem
          style={{ display: "none" }}
          disabled
          value={selectedOption.value ?? UNDEFINED_SENTINEL_VALUE}
        />
      )}
      {isEmpty && <MenuItem disabled>No options</MenuItem>}
      {!isEmpty && shown.length === 0 && <MenuItem disabled>{t("noMatchingOptions")}</MenuItem>}
      {!selectedOption && <MenuItem style={{ display: "none" }} value={INVALID_SENTINEL_VALUE} />}
    </Select>
  );
}

function FieldInput({
  actionHandler,
  field,
  path,
}: {
  actionHandler: (action: EditorSettingsTreeAction) => void;
  field: Immutable<EditorSettingsTreeField>;
  path: readonly string[];
}): React.JSX.Element {
  const { classes } = useStyles();

  const handleMessagePathChange = useCallback(
    (value: string) => {
      actionHandler({
        action: "update",
        payload: { path, input: "messagepath", value },
      });
    },
    [actionHandler, path],
  );

  switch (field.input) {
    case "autocomplete":
      return (
        <Autocomplete
          data-testid="FieldEditor-Autocomplete"
          className={classes.autocomplete}
          size="small"
          freeSolo={true}
          value={field.value}
          disabled={field.disabled}
          readOnly={field.readonly}
          slotProps={{
            clearIndicator: {
              size: "small",
              className: classes.clearIndicator,
            },
          }}
          clearIcon={<CancelIcon fontSize="small" />}
          renderInput={(params) => (
            <TextField
              {...params}
              slotProps={{
                ...params.slotProps,
                input: { ...params.slotProps.input, inputComponent: HighlightedInput },
                htmlInput: {
                  ...params.slotProps.htmlInput,
                  "aria-label": field.label,
                  renderValue: renderTopicText,
                },
              }}
              variant="filled"
              size="small"
              placeholder={field.placeholder}
            />
          )}
          renderOption={({ key, ...props }, option) => (
            <li key={key} {...props}>
              {/* One item, since the option is a flex row */}
              <span>{renderTopicText(option) ?? option}</span>
            </li>
          )}
          onInputChange={(_event, value, reason) => {
            if (reason === "input") {
              actionHandler({ action: "update", payload: { path, input: "autocomplete", value } });
            }
          }}
          onChange={(_event, value) => {
            actionHandler({
              action: "update",
              payload: { path, input: "autocomplete", value: value ?? undefined },
            });
          }}
          options={field.items}
        />
      );
    case "number":
      return (
        <NumberInput
          data-testid="FieldEditor-NumberInput"
          inputAriaLabel={field.label}
          size="small"
          variant="filled"
          value={field.value}
          disabled={field.disabled}
          readOnly={field.readonly}
          placeholder={field.placeholder}
          fullWidth
          max={field.max}
          min={field.min}
          precision={field.precision}
          step={field.step}
          onChange={(value) => {
            actionHandler({ action: "update", payload: { path, input: "number", value } });
          }}
        />
      );
    case "toggle":
      return (
        <ToggleButtonGroup
          data-testid="FieldEditor-ToggleButtonGroup-toggle"
          aria-label={field.label}
          className={classes.styledToggleButtonGroup}
          fullWidth
          value={field.value ?? UNDEFINED_SENTINEL_VALUE}
          exclusive
          disabled={field.disabled}
          size="small"
          onChange={(_event, value) => {
            if (value != undefined && field.readonly !== true) {
              actionHandler({
                action: "update",
                payload: {
                  path,
                  input: "toggle",
                  value: value === UNDEFINED_SENTINEL_VALUE ? undefined : value,
                },
              });
            }
          }}
        >
          {field.options.map((opt) => (
            <ToggleButton
              key={(typeof opt === "object" ? opt.value : opt) ?? UNDEFINED_SENTINEL_VALUE}
              value={(typeof opt === "object" ? opt.value : opt) ?? UNDEFINED_SENTINEL_VALUE}
            >
              {typeof opt === "object" ? opt.label : opt}
            </ToggleButton>
          ))}
        </ToggleButtonGroup>
      );
    case "string":
      return (
        <TextField
          data-testid="FieldEditor-TextField"
          variant="filled"
          size="small"
          fullWidth
          disabled={field.disabled}
          value={field.value ?? ""}
          placeholder={field.placeholder}
          slotProps={{
            htmlInput: { "aria-label": field.label },
            input: {
              readOnly: field.readonly,
            },
          }}
          onChange={(event) => {
            actionHandler({
              action: "update",
              payload: { path, input: "string", value: event.target.value },
            });
          }}
        />
      );
    case "multiline-string":
      return (
        <TextField
          data-testid="FieldEditor-MultilineTextField"
          variant="filled"
          size="small"
          fullWidth
          multiline
          minRows={2}
          maxRows={12}
          disabled={field.disabled}
          value={field.value ?? ""}
          placeholder={field.placeholder}
          slotProps={{
            htmlInput: { "aria-label": field.label },
            input: { readOnly: field.readonly },
          }}
          onChange={(event) => {
            actionHandler({
              action: "update",
              payload: { path, input: "multiline-string", value: event.target.value },
            });
          }}
        />
      );
    case "boolean":
      return (
        <ToggleButtonGroup
          data-testid="FieldEditor-ToggleButtonGroup-boolean"
          aria-label={field.label}
          className={classes.styledToggleButtonGroup}
          fullWidth
          value={field.value ?? false}
          exclusive
          disabled={field.disabled}
          size="small"
          onChange={(_event, value) => {
            if (value != undefined && field.readonly !== true) {
              actionHandler({
                action: "update",
                payload: { path, input: "boolean", value },
              });
            }
          }}
        >
          <ToggleButton value={false}>Off</ToggleButton>
          <ToggleButton value={true}>On</ToggleButton>
        </ToggleButtonGroup>
      );
    case "rgb":
      return (
        <ColorPickerInput
          label={field.label}
          alphaType="none"
          disabled={field.disabled}
          readOnly={field.readonly}
          placeholder={field.placeholder}
          value={field.value?.toString()}
          onChange={(value) => {
            actionHandler({
              action: "update",
              payload: { path, input: "rgb", value },
            });
          }}
          hideClearButton={field.hideClearButton}
        />
      );
    case "rgba":
      return (
        <ColorPickerInput
          label={field.label}
          alphaType="alpha"
          disabled={field.disabled}
          readOnly={field.readonly}
          placeholder={field.placeholder}
          value={field.value?.toString()}
          onChange={(value) => {
            actionHandler({
              action: "update",
              payload: { path, input: "rgba", value },
            });
          }}
        />
      );
    case "messagepath":
      return (
        <MessagePathInput
          variant="filled"
          path={field.value ?? ""}
          disabled={field.disabled}
          readOnly={field.readonly}
          supportsMathModifiers={field.supportsMathModifiers ?? field.supportsMessagePathFunctions}
          supportsStreamModifiers={field.supportsTimeSeriesMessagePathFunctions}
          supportsNumbers={field.supportsNumbers}
          onChange={handleMessagePathChange}
          validTypes={field.validTypes}
          validTopics={field.validTopics}
        />
      );
    case "select":
      if ("allowCustomValue" in field) {
        return <CustomValueSelect actionHandler={actionHandler} field={field} path={path} />;
      }
      return <SelectField actionHandler={actionHandler} field={field} path={path} />;
    case "gradient":
      return (
        <ColorGradientInput
          colors={field.value}
          disabled={field.disabled}
          readOnly={field.readonly}
          onChange={(value) => {
            actionHandler({ action: "update", payload: { path, input: "gradient", value } });
          }}
        />
      );
    case "vec3":
      return (
        <VecInput<NonNullable<SettingsTreeFieldVec3["value"]>>
          label={field.label}
          size={3}
          step={field.step}
          placeholder={field.placeholder}
          value={field.value}
          precision={field.precision}
          disabled={field.disabled}
          readOnly={field.readonly}
          min={field.min}
          max={field.max}
          onChange={(value) => {
            actionHandler({ action: "update", payload: { path, input: "vec3", value } });
          }}
        />
      );
    case "vec2":
      return (
        <VecInput<NonNullable<SettingsTreeFieldVec2["value"]>>
          label={field.label}
          size={2}
          step={field.step}
          value={field.value}
          placeholder={field.placeholder}
          precision={field.precision}
          disabled={field.disabled}
          readOnly={field.readonly}
          min={field.min}
          max={field.max}
          onChange={(value) => {
            actionHandler({ action: "update", payload: { path, input: "vec2", value } });
          }}
        />
      );
    case "legendcontrols":
      return <LegendControls />;
    case "slider":
      return (
        <Slider
          aria-label={field.label}
          className={classes.slider}
          value={field.value}
          min={field.min}
          max={field.max}
          step={field.step}
          size="small"
          valueLabelDisplay="auto"
          onChange={(_, value) => {
            actionHandler({
              action: "update",
              payload: { path, input: "slider", value },
            });
          }}
        />
      );
  }
}

function FieldLabel({
  field,
}: Readonly<{ field: Immutable<EditorSettingsTreeField> }>): React.JSX.Element {
  const { classes } = useStyles();

  if (field.input === "vec2" || field.input === "vec3") {
    const labels = field.labels ?? ["X", "Y", "Z"].slice(0, field.input === "vec2" ? 2 : 3);
    return (
      <div className={classes.multiLabelWrapper}>
        {field.help ? (
          <InfoTooltip
            className={classes.fieldLabelHelp}
            title={<Typography variant="subtitle2">{field.help}</Typography>}
            placement="top"
            arrow
          >
            <Typography variant="subtitle2" noWrap color="textSecondary">
              {field.label}
            </Typography>
          </InfoTooltip>
        ) : (
          <Typography
            title={field.label}
            variant="subtitle2"
            noWrap
            color="textSecondary"
            style={{ flex: "auto" }}
          >
            {field.label}
          </Typography>
        )}
        {labels.map((label, index) => (
          <Typography
            key={label}
            title={field.label}
            variant="subtitle2"
            noWrap
            color="textSecondary"
            style={{ gridColumn: index === 0 ? "span 1" : "2 / span 1", flex: "auto" }}
          >
            {label}
          </Typography>
        ))}
      </div>
    );
  } else {
    const label = (
      <Typography
        className={classes.fieldLabel}
        // The help tooltip covers it; a native title would show on top
        title={field.help ? undefined : field.label}
        variant="subtitle2"
      >
        {field.label}
      </Typography>
    );
    // Help shows on hover, and on a tap where there is no hover
    return field.help ? (
      <InfoTooltip
        className={classes.fieldLabelHelp}
        title={<Typography variant="subtitle2">{field.help}</Typography>}
        placement="top"
        arrow
      >
        {label}
      </InfoTooltip>
    ) : (
      label
    );
  }
}

function FieldEditorComponent(props: Readonly<FieldEditorProps>): React.JSX.Element {
  const indent = Math.min(props.indent ?? props.path.length, 4);
  const paddingLeft = 0.75 + 2 * (indent - 1);
  const { classes, cx } = useStyles();
  const { classes: highlight } = useHighlightStyles();
  const highlighted = useIsHighlighted(props.path);
  const labelRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (highlighted) {
      if (labelRef.current) {
        scrollSettingsRowIntoView(labelRef.current, "smooth");
      }
    }
  }, [highlighted]);

  return (
    <>
      <Stack
        ref={labelRef}
        className={cx({ [highlight.highlighted]: highlighted })}
        direction="row"
        alignItems="center"
        justifyContent="flex-end"
        gap={0.5}
        paddingLeft={paddingLeft}
        fullHeight
        data-testid="FieldEditor"
      >
        {props.field.error && (
          <InfoTooltip
            className={classes.statusIcon}
            arrow
            placement="top"
            aria-label={props.field.error}
            title={<Typography variant="subtitle2">{props.field.error}</Typography>}
          >
            <ErrorIcon color="error" fontSize="small" />
          </InfoTooltip>
        )}
        {!props.field.error && props.field.warning && (
          <InfoTooltip
            className={classes.statusIcon}
            arrow
            placement="top"
            aria-label={props.field.warning}
            title={<Typography variant="subtitle2">{props.field.warning}</Typography>}
          >
            <WarningIcon color="warning" fontSize="small" data-testid="FieldEditor-warning" />
          </InfoTooltip>
        )}
        <FieldLabel field={props.field} />
      </Stack>
      <Tooltip
        arrow
        placement="right"
        title={
          props.field.tooltip ? (
            <Typography variant="subtitle2">{props.field.tooltip}</Typography>
          ) : undefined
        }
      >
        <div
          className={cx(classes.fieldWrapper, {
            [highlight.highlighted]: highlighted,
            [classes.error]: props.field.error != undefined,
            [classes.warning]: props.field.error == undefined && props.field.warning != undefined,
          })}
        >
          <FieldInput actionHandler={props.actionHandler} field={props.field} path={props.path} />
        </div>
      </Tooltip>
      {props.field.caption && (
        <Typography
          variant="caption"
          color="text.secondary"
          className={classes.caption}
          data-testid="FieldEditor-caption"
        >
          {props.field.caption}
        </Typography>
      )}
      <Stack paddingBottom={0.25} style={{ gridColumn: "span 2" }} />
    </>
  );
}

export const FieldEditor = React.memo(FieldEditorComponent);
