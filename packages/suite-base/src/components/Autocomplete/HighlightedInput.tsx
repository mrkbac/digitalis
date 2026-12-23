// SPDX-License-Identifier: MPL-2.0

import { useForkRef } from "@mui/material";
import * as React from "react";
import { useCallback, useLayoutEffect, useMemo, useRef } from "react";

import { useStyles } from "./HighlightedInput.style";

type Props = Omit<React.ComponentPropsWithRef<"input">, "value"> & {
  value?: string;
  /** Draws the value in color; it must keep every character. Undefined leaves the input as it is. */
  renderValue?: (value: string) => React.ReactNode;
  /** Set by MUI */
  ownerState?: unknown;
};

/** An `inputComponent` that draws its value in color: a text input can only have one color itself. */
export function HighlightedInput({
  renderValue,
  ownerState: _ownerState,
  ref,
  className,
  onScroll,
  ...props
}: Props): React.JSX.Element {
  const { classes, cx } = useStyles();
  const { value = "", disabled } = props;
  const inputRef = useRef<HTMLInputElement>(null);
  const overlayRef = useRef<HTMLDivElement>(null);
  const highlighted = useMemo(
    (): React.ReactNode => (value !== "" && disabled !== true ? renderValue?.(value) : undefined),
    [value, disabled, renderValue],
  );
  const hasHighlight = highlighted != undefined;

  const syncScroll = useCallback(() => {
    if (overlayRef.current && inputRef.current) {
      overlayRef.current.scrollLeft = inputRef.current.scrollLeft;
    }
  }, []);
  useLayoutEffect(syncScroll, [syncScroll, highlighted]);

  const setRef = useForkRef(ref, inputRef);

  return (
    <>
      <input
        {...props}
        ref={setRef}
        className={cx(className, { [classes.input]: hasHighlight })}
        onScroll={(event) => {
          syncScroll();
          onScroll?.(event);
        }}
      />
      {hasHighlight && (
        <div ref={overlayRef} aria-hidden className={cx(className, classes.overlay)}>
          {highlighted}
        </div>
      )}
    </>
  );
}
