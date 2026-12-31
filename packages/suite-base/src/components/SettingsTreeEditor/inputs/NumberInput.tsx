// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import cx from "clsx";
import * as _ from "lodash-es";
import { useCallback, useRef, useState } from "react";

import { useLatest } from "@digitalis/hooks";
import { IconButton, TextField, TextFieldProps } from "@digitalis/suite-base/ui";
import { ChevronLeftIcon, ChevronRightIcon } from "@digitalis/theme/src/icons";

import classes from "./NumberInput.module.css";

const Constants = {
  ScrubPrecision: 4,
  /** More decimals than are shown, so that slow drags add up */
  ExtraScrubPrecision: 3,
  /** How far the pointer moves sideways before a press becomes a scrub */
  MouseDeadZonePx: 3,
  TouchDeadZonePx: 8,
} as const;

export function NumberInput(
  props: {
    max?: number;
    min?: number;
    precision?: number;
    readOnly?: boolean;
    step?: number;
    value?: number;
    onChange: (value: undefined | number) => void;
    /** Accessible name of the input element itself */
    inputAriaLabel?: string;
    /**
     * Shows all decimals of `precision`, aligned to the right, so that no digit changes its place when
     * the value does. For values that change while you look at them.
     */
    isSteady?: boolean;
    /** Something else than a number is typed or pasted, such as `$` or `*` */
    onStartExpression?: (text: string) => void;
    /**
     * For a value of unknown size: dragging changes it by about `step` and lands on `precision`
     * decimals (-2: whole hundreds), while a typed number keeps all of its digits.
     */
    scrub?: { step: number; precision: number };
  } & Omit<TextFieldProps, "onChange">,
): React.JSX.Element {
  const {
    value,
    step = 1,
    min,
    max,
    onChange,
    disabled,
    readOnly,
    precision = 100,
    inputAriaLabel,
    isSteady = false,
    scrub: valueScrub,
    onKeyDown,
    onStartExpression,
    ...textFieldProps
  } = props;

  /** What is typed into a steady field: the value alone would lose a leading minus or a last zero */
  const [draft, setDraft] = useState<string | undefined>();

  const inputRef = useRef<HTMLInputElement>(null);

  // Maintain our own internal scrub value during the scrub to prevent jitter.
  const scrubValue = useRef(0);

  const latestValue = useLatest(value);

  const placeHolderValue = Number.isFinite(Number(props.placeholder))
    ? Number(props.placeholder)
    : undefined;

  const updateValue = useCallback(
    (newValue: undefined | number, decimals: number) => {
      if (disabled === true || readOnly === true) {
        return;
      }

      const clampedValue =
        newValue == undefined
          ? undefined
          : _.clamp(newValue, min ?? Number.NEGATIVE_INFINITY, max ?? Number.POSITIVE_INFINITY);
      onChange(clampedValue != undefined ? _.round(clampedValue, decimals) : clampedValue);
    },
    [disabled, readOnly, min, max, onChange],
  );

  const typedPrecision = valueScrub ? 100 : precision;
  const scrubStep = valueScrub?.step ?? step;
  const scrubPrecision = valueScrub?.precision ?? precision;

  // A scrub starts once the pointer has moved past a small dead zone, so a click or tap that
  // wobbles a pixel focuses the field to type instead of changing the value.
  const scrub = useRef<{ pointerId: number; startX: number; lastX: number; active: boolean }>(
    undefined,
  );
  const onPointerDown = useCallback(
    (event: React.PointerEvent<HTMLInputElement>) => {
      if (disabled === true || readOnly === true || (event.button !== 0 && event.button !== -1)) {
        return;
      }
      event.currentTarget.setPointerCapture(event.pointerId);
      scrub.current = {
        pointerId: event.pointerId,
        startX: event.clientX,
        lastX: event.clientX,
        active: false,
      };
      const scrubStart = latestValue.current ?? placeHolderValue ?? 0;
      scrubValue.current = Number.isFinite(scrubStart) ? scrubStart : 0;
    },
    [disabled, readOnly, latestValue, placeHolderValue],
  );

  const onPointerEnd = useCallback((event: React.PointerEvent<HTMLInputElement>) => {
    if (scrub.current?.pointerId !== event.pointerId) {
      return;
    }
    scrub.current = undefined;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  }, []);

  const onPointerMove = useCallback(
    (event: React.PointerEvent<HTMLInputElement>) => {
      const state = scrub.current;
      if (state?.pointerId !== event.pointerId) {
        return;
      }
      if (!state.active) {
        const deadZone =
          event.pointerType === "mouse" ? Constants.MouseDeadZonePx : Constants.TouchDeadZonePx;
        if (Math.abs(event.clientX - state.startX) < deadZone) {
          return;
        }
        state.active = true;
        state.lastX = event.clientX;
        // Scrubbing, not typing: no caret, and no keyboard popping up on a phone
        event.currentTarget.blur();
        return;
      }
      event.preventDefault();
      // Measured from clientX: touch pointers have no movementX in every browser (Safari)
      const movement = event.clientX - state.lastX;
      state.lastX = event.clientX;
      const scale = event.shiftKey ? 10 : 1;
      const delta =
        Math.sign(movement) * Math.pow(Math.abs(movement), 1.5) * 0.1 * scrubStep * scale;
      scrubValue.current = _.round(
        scrubValue.current + delta,
        valueScrub ? scrubPrecision + Constants.ExtraScrubPrecision : Constants.ScrubPrecision,
      );
      updateValue(scrubValue.current, scrubPrecision);
    },
    [scrubPrecision, scrubStep, updateValue, valueScrub],
  );

  // A number input doesn't tell its text while that is no number yet, such as `-` or `20+`
  const unfinished = useRef<string | undefined>(undefined);
  const hasTypedNumber = useRef(false);
  const startExpression = (event: React.KeyboardEvent, start: (text: string) => void) => {
    const { key } = event;
    if (key === "Backspace") {
      unfinished.current = unfinished.current?.slice(0, -1);
    }
    if (event.ctrlKey || event.metaKey) {
      hasTypedNumber.current = false; // Everything may be selected now
      return;
    }
    if (key.length !== 1) {
      return;
    }
    // Letters after a number are a typo or a unit, others the name of a variable
    if (/[$=*/()]/.test(key) || (/[a-df-z_]/i.test(key) && !hasTypedNumber.current)) {
      event.preventDefault();
      // `20/` goes on with the number; anything else starts anew
      const before = unfinished.current ?? (/[*/]/.test(key) ? (value ?? "") : "");
      unfinished.current = undefined;
      start(`${before}${key}`);
    } else if (/\d\+$/.test(unfinished.current ?? "") && /\d/.test(key)) {
      event.preventDefault();
      const before = unfinished.current;
      unfinished.current = undefined;
      start(`${before}${key}`);
    } else if (unfinished.current != undefined) {
      unfinished.current += key;
    } else if (/[+-]/.test(key)) {
      const isReplaced = (document.getSelection()?.toString() ?? "") !== "";
      unfinished.current = `${isReplaced ? "" : (inputRef.current?.value ?? "")}${key}`;
    }
    hasTypedNumber.current ||= /\d/.test(key);
  };

  const displayValue =
    inputRef.current === document.activeElement
      ? value
      : value != undefined
        ? _.round(value, precision)
        : undefined;
  // + 0 turns -0 into 0
  const steadyValue =
    value != undefined ? (_.round(value, precision) + 0).toFixed(precision) : undefined;

  return (
    <TextField
      {...textFieldProps}
      disabled={disabled}
      value={(isSteady ? (draft ?? steadyValue) : displayValue) ?? ""}
      onChange={(event) => {
        const text = event.target.value;
        if (text.length > 0) {
          unfinished.current = undefined;
        } else if (unfinished.current == undefined) {
          hasTypedNumber.current = false;
        }
        if (isSteady) {
          setDraft(text);
          if (text.length === 0) {
            return;
          }
        }
        updateValue(text.length > 0 ? Number(text) : undefined, typedPrecision);
      }}
      onKeyDown={(event) => {
        if (event.key === "ArrowUp" || event.key === "ArrowDown") {
          setDraft(undefined);
        }
        if (onStartExpression) {
          startExpression(event, onStartExpression);
        }
        onKeyDown?.(event);
      }}
      onPaste={(event) => {
        const text = event.clipboardData.getData("text").trim();
        if (onStartExpression && /[$=*/()]|[\d.]\s*[+-]/.test(text)) {
          event.preventDefault();
          onStartExpression(text);
        }
      }}
      type="number"
      className={cx(
        classes.textField,
        isSteady && classes.textFieldSteady,
        readOnly === true && classes.textFieldReadonly,
      )}
      slotProps={{
        htmlInput: {
          ref: inputRef,
          "aria-label": inputAriaLabel,
          onInput: (event: React.InputEvent<HTMLInputElement>) => {
            // `20-5` is no number to the input, `-5` typed over a selected 20 is one
            const text = unfinished.current ?? "";
            if (event.currentTarget.value === "" && /\d-\d$/.test(text)) {
              unfinished.current = undefined;
              onStartExpression?.(text);
            }
          },
          onBlur: () => {
            setDraft(undefined);
            unfinished.current = undefined;
            hasTypedNumber.current = false;
          },
          step,
          onPointerDown,
          onPointerUp: onPointerEnd,
          onPointerCancel: onPointerEnd,
          onLostPointerCapture: onPointerEnd,
          onPointerMove,
        },
        input: {
          readOnly,
          startAdornment: (
            <IconButton
              className={classes.iconButton}
              size="small"
              edge="start"
              tabIndex={-1} // Disable tabbing to the step buttons.
              onClick={(event: React.MouseEvent) => {
                updateValue(
                  (value ?? placeHolderValue ?? 0) - (event.shiftKey ? step * 10 : step),
                  precision,
                );
              }}
            >
              <ChevronLeftIcon fontSize="small" />
            </IconButton>
          ),
          endAdornment: (
            <IconButton
              className={classes.iconButton}
              size="small"
              edge="end"
              tabIndex={-1} // Disable tabbing to the step buttons.
              onClick={(event: React.MouseEvent) => {
                updateValue(
                  (value ?? placeHolderValue ?? 0) + (event.shiftKey ? step * 10 : step),
                  precision,
                );
              }}
            >
              <ChevronRightIcon fontSize="small" />
            </IconButton>
          ),
        },
      }}
    />
  );
}
