// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import * as _ from "lodash-es";
import { useCallback, useEffect, useRef, ReactNode, useState, useLayoutEffect } from "react";
import { makeStyles } from "tss-react/mui";

export type HoverOverEvent = {
  /** Hovered `fraction` value */
  fraction: number;
  /** Current hovered X position in client coordinates */
  clientX: number;
  /** Current hovered Y position in client coordinates */
  clientY: number;
};

type Props = {
  fraction: number | undefined;
  disabled?: boolean;
  onChange: (value: number) => void;
  onHoverOver?: (event: HoverOverEvent) => void;
  onHoverOut?: () => void;
  renderSlider?: (value?: number) => ReactNode;
};

const useStyles = makeStyles()((theme) => ({
  root: {
    label: "Slider-root",
    display: "flex",
    width: "100%",
    height: "100%",
    position: "relative",
    alignItems: "center",
    cursor: "pointer",
    // A finger dragging along the timeline seeks; without this the browser takes it as a scroll
    // and cancels the drag.
    touchAction: "none",
  },
  rootDisabled: {
    label: "Slider-rootDisabled",
    cursor: "not-allowed",
    opacity: theme.palette.action.disabledOpacity,
  },
  range: {
    label: "Slider-range",
    backgroundColor: theme.palette.action.active,
    position: "absolute",
    height: "100%",
  },
}));

function defaultRenderSlider(value: number | undefined, className: string): ReactNode {
  if (value == undefined || isNaN(value)) {
    return null;
  }
  return <div className={className} style={{ width: `${value * 100}%` }} />;
}

export default function Slider(props: Props): React.JSX.Element {
  const {
    fraction,
    disabled = false,
    renderSlider = defaultRenderSlider,
    onHoverOver,
    onHoverOut,
    onChange,
  } = props;
  const { classes, cx } = useStyles();

  const elRef = useRef<HTMLDivElement | null>(null);

  const getValueAtMouse = useCallback((ev: React.MouseEvent | MouseEvent): number => {
    if (!elRef.current) {
      return 0;
    }
    const { left, right } = elRef.current.getBoundingClientRect();
    const scaled = (ev.clientX - left) / (right - left);
    return _.clamp(scaled, 0, 1);
  }, []);

  const [mouseDown, setMouseDown] = useState(false);
  const mouseDownRef = useRef(mouseDown);
  useLayoutEffect(() => {
    mouseDownRef.current = mouseDown;
  }, [mouseDown]);

  const [mouseInside, setMouseInside] = useState(false);
  const mouseInsideRef = useRef(mouseInside);
  useLayoutEffect(() => {
    mouseInsideRef.current = mouseInside;
  }, [mouseInside]);

  const onMouseEnter = useCallback(() => {
    setMouseInside(true);
  }, []);

  const onMouseLeave = useCallback(() => {
    setMouseInside(false);
    if (!mouseDownRef.current) {
      onHoverOut?.();
    }
  }, [onHoverOut]);

  // The pointer that drags, so another finger lifting doesn't end its drag
  const dragPointerRef = useRef<number | undefined>(undefined);

  // Up ends the drag; so does cancel (the browser took the touch, e.g. for a system gesture),
  // losing the implicit touch capture, or the window losing focus. Without these, a drag that
  // never sees its pointerup would keep seeking on every later hover.
  const onPointerUp = useCallback(
    (ev?: PointerEvent | FocusEvent): void => {
      if (ev != undefined && "pointerId" in ev && ev.pointerId !== dragPointerRef.current) {
        return;
      }
      dragPointerRef.current = undefined;
      setMouseDown(false);
      if (!mouseInsideRef.current) {
        onHoverOut?.();
      }
    },
    [onHoverOut],
  );

  // Shows the hovered value, and seeks to it while dragging.
  const moveTo = useCallback(
    (ev: React.PointerEvent | PointerEvent, { seek }: { seek: boolean }): void => {
      if (disabled) {
        return;
      }
      const val = getValueAtMouse(ev);
      if (elRef.current) {
        const elRect = elRef.current.getBoundingClientRect();
        onHoverOver?.({
          fraction: val,
          clientX: ev.clientX,
          clientY: elRect.y + elRect.height / 2,
        });
      }
      if (seek) {
        onChange(val);
      }
    },
    [disabled, getValueAtMouse, onChange, onHoverOver],
  );

  // Hovering over the <div/>. A drag follows the window's events instead, also outside the div.
  const onPointerMove = useCallback(
    (ev: React.PointerEvent): void => {
      if (!mouseDownRef.current) {
        moveTo(ev, { seek: false });
      }
    },
    [moveTo],
  );

  const onDragMove = useCallback(
    (ev: PointerEvent): void => {
      // Only the pointer that started the drag, not another finger
      if (ev.pointerId === dragPointerRef.current) {
        moveTo(ev, { seek: true });
      }
    },
    [moveTo],
  );

  const onPointerDown = useCallback(
    (ev: React.PointerEvent<HTMLDivElement>): void => {
      // A second finger during a drag must not seek or steal the drag
      if (disabled || dragPointerRef.current != undefined) {
        return;
      }
      if (document.activeElement instanceof HTMLElement) {
        document.activeElement.blur();
      }
      ev.preventDefault();
      onChange(getValueAtMouse(ev));
      dragPointerRef.current = ev.pointerId;
      setMouseDown(true);
    },
    [disabled, getValueAtMouse, onChange],
  );

  useEffect(() => {
    if (mouseDown) {
      window.addEventListener("pointerup", onPointerUp);
      window.addEventListener("pointercancel", onPointerUp);
      window.addEventListener("lostpointercapture", onPointerUp);
      window.addEventListener("blur", onPointerUp);
      window.addEventListener("pointermove", onDragMove);
      return () => {
        window.removeEventListener("pointerup", onPointerUp);
        window.removeEventListener("pointercancel", onPointerUp);
        window.removeEventListener("lostpointercapture", onPointerUp);
        window.removeEventListener("blur", onPointerUp);
        window.removeEventListener("pointermove", onDragMove);
      };
    }
    return undefined;
  }, [mouseDown, onDragMove, onPointerUp]);

  return (
    <div
      ref={elRef}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      className={cx(classes.root, {
        [classes.rootDisabled]: disabled,
      })}
    >
      {renderSlider(fraction, classes.range)}
    </div>
  );
}
