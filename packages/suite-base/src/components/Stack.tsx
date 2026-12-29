// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import cx from "clsx";
import { CSSProperties, PropsWithChildren } from "react";

import "./Stack.css";

/** `theme.spacing`: steps of 8 px. */
const px = (steps: number | undefined) => (steps == undefined ? undefined : steps * 8);

/** A flex box. Its props are inline styles, so a class for the same property has no effect. */
export default function Stack(
  props: PropsWithChildren<StackProps> & { ref?: React.Ref<HTMLDivElement> },
): React.JSX.Element {
  const {
    alignItems,
    alignSelf,
    children,
    className,
    direction,
    flex,
    flexGrow,
    flexShrink,
    flexWrap,
    fullHeight = false,
    fullWidth = false,
    gap,
    inline = false,
    justifyContent,
    overflow,
    overflowX,
    overflowY,
    padding,
    paddingX,
    paddingY,
    paddingBottom = paddingY ?? padding,
    paddingLeft = paddingX ?? padding,
    paddingRight = paddingX ?? padding,
    paddingTop = paddingY ?? padding,
    paddingBlock,
    paddingBlockStart,
    paddingInline,
    paddingInlineStart,
    position,
    testId,
    style,
    zeroMinWidth = false,
    ref,
    ...rest
  } = props;

  return (
    <div
      ref={ref}
      className={cx("ui-Stack", inline && "ui-Stack-inline", className)}
      style={{
        flexDirection: direction,
        flex,
        ...(flexGrow != undefined && { flexGrow }),
        ...(flexShrink != undefined && { flexShrink }),
        flexWrap,
        justifyContent,
        alignItems,
        alignSelf,
        overflow,
        ...(overflowX != undefined && { overflowX }),
        ...(overflowY != undefined && { overflowY }),
        position,
        minWidth: zeroMinWidth ? 0 : undefined,
        height: fullHeight ? "100%" : undefined,
        width: fullWidth ? "100%" : undefined,
        gap: px(gap),
        paddingTop: px(paddingTop ?? paddingBlockStart ?? paddingBlock),
        paddingBottom: px(paddingBottom ?? paddingBlock),
        paddingLeft: px(paddingLeft ?? paddingInlineStart ?? paddingInline),
        paddingRight: px(paddingRight ?? paddingInline),
        ...style,
      }}
      data-testid={testId}
      {...rest}
    >
      {children}
    </div>
  );
}

export type StackProps = {
  /** Class name applied to the root element. */
  className?: string;

  /**
   * Defines the `flex-direction` style property.
   * @default 'column'
   */
  direction?: CSSProperties["flexDirection"];

  /** Make stack 100% height. */
  fullHeight?: boolean;

  /** Make stack 100% height. */
  fullWidth?: boolean;

  /** Sets the display to inline-flex property. */
  inline?: boolean;

  /** Defines the `justify-content` style property. */
  justifyContent?: CSSProperties["justifyContent"];

  /** Defines the `align-items` style property. */
  alignItems?: CSSProperties["alignItems"];

  /** Defines the `align-self` style property. */
  alignSelf?: CSSProperties["alignSelf"];

  /** Defines the `gap` style property using `theme.spacing` increments. */
  gap?: number;

  /** Defines the `overflow` style property. */
  overflow?: CSSProperties["overflow"];

  /** Defines the `overflow-x` style property. */
  overflowX?: CSSProperties["overflowX"];

  /** Defines the `overflow-y` style property. */
  overflowY?: CSSProperties["overflowY"];

  /** Defines the `padding` style property using `theme.spacing` increments. */
  padding?: number;

  /**
   * Defines the `padding-left` and `padding-right` style property using `theme.spacing` increments. */
  paddingX?: number;

  /** Defines the padding-top` and `padding-bottom` style property using `theme.spacing` increments. */
  paddingY?: number;

  /** Defines the vertical `padding-top` style property using `theme.spacing` increments. */
  paddingTop?: number;

  /** Defines the vertical `padding-bottom` style property using `theme.spacing` increments. */
  paddingBottom?: number;

  /** Defines the vertical `padding-left` style property using `theme.spacing` increments. */
  paddingLeft?: number;

  /** Defines the vertical `padding-right` style property using `theme.spacing` increments. */
  paddingRight?: number;

  /** Defines the vertical `padding-block` style property using `theme.spacing` increments. */
  paddingBlock?: number;

  /** Defines the vertical `padding-block-start` style property using `theme.spacing` increments. */
  paddingBlockStart?: number;

  /** Defines the vertical `padding-inline` style property using `theme.spacing` increments. */
  paddingInline?: number;

  /** Defines the vertical `padding-inline-start` style property using `theme.spacing` increments. */
  paddingInlineStart?: number;

  /** Defines the `position` style property. */
  position?: CSSProperties["position"];

  /** Defines the `data-testid` for testing purposes. */
  testId?: string;

  /** Defines the `flex` style property. */
  flex?: CSSProperties["flex"];

  /** Defines the `flex-grow` style property. */
  flexGrow?: CSSProperties["flexGrow"];

  /** Defines the `flex-shrink` style property. */
  flexShrink?: CSSProperties["flexShrink"];

  /** Defines the `flex-wrap` style property. */
  flexWrap?: CSSProperties["flexWrap"];

  /** Sets the minWidth to zero */
  zeroMinWidth?: boolean;

  /** CSS styles to apply to the component. */
  style?: CSSProperties;

  /** HTML title attribute */
  title?: string;

  /** Standard pointer events. */
  onPointerEnter?: React.DOMAttributes<HTMLDivElement>["onPointerEnter"];
  onPointerLeave?: React.DOMAttributes<HTMLDivElement>["onPointerLeave"];
  onPointerUp?: React.DOMAttributes<HTMLDivElement>["onPointerUp"];
};
