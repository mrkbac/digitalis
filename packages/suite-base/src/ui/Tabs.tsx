// SPDX-License-Identifier: MPL-2.0

import { Tabs as BaseTabs } from "@base-ui/react/tabs";
import cx from "clsx";
import {
  type ComponentPropsWithRef,
  type HTMLAttributes,
  type ReactNode,
  type Ref,
  useLayoutEffect,
  useRef,
} from "react";

import { useForkRef } from "./hooks";
import type { DataAttributes } from "./shared";
import "./Buttons.css";
import "./Tabs.css";

export type TabsProps = Omit<ComponentPropsWithRef<"div">, "onChange"> & {
  onChange?: (event: any, value: any) => void;
  orientation?: "horizontal" | "vertical";
  slotProps?: { scroller?: HTMLAttributes<HTMLElement> & { ref?: Ref<HTMLDivElement> } };
  textColor?: "primary" | "inherit";
  value: unknown;
  /** Scrolls sideways when the tabs don't fit. */
  variant?: "standard" | "scrollable";
};

export function Tabs({
  "aria-label": label,
  children,
  className,
  onChange,
  orientation = "horizontal",
  slotProps,
  textColor = "primary",
  value,
  variant = "standard",
  ...rest
}: TabsProps): React.JSX.Element {
  const {
    ref: scrollerPropsRef,
    className: scrollerClassName,
    ...scroller
  } = slotProps?.scroller ?? {};
  const scrollerRef = useRef<HTMLDivElement>(null);
  const setScroller = useForkRef(scrollerRef, scrollerPropsRef);
  useLayoutEffect(() => {
    const element = scrollerRef.current;
    const tab = element?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
    if (!element || !tab || variant !== "scrollable") {
      return;
    }
    // Not scrollIntoView, which also scrolls the page around the tabs. A bit of the next tab shows,
    // so that a mouse without a sideways wheel can reach it
    const start = tab.offsetLeft - 32;
    const end = tab.offsetLeft + tab.offsetWidth + 32;
    if (start < element.scrollLeft) {
      element.scrollLeft = start;
    } else if (end > element.scrollLeft + element.clientWidth) {
      element.scrollLeft = end - element.clientWidth;
    }
  }, [value, variant]);
  return (
    <BaseTabs.Root
      {...rest}
      value={value}
      orientation={orientation}
      onValueChange={(picked, details) => {
        // Not when a tab goes away: its owner picks the next one
        if (details.reason === "none") {
          onChange?.(details.event, picked);
        }
      }}
      className={cx(
        "ui-Tabs",
        `ui-Tabs-${orientation}`,
        textColor === "inherit" && "ui-Tabs-inherit",
        className,
      )}
    >
      <div
        {...scroller}
        ref={setScroller}
        onKeyDown={(event) => {
          scroller.onKeyDown?.(event);
          // Theirs also at the first and the last tab, not the playback's
          if (event.key === "Home" || event.key === "End") {
            event.preventDefault();
          }
        }}
        className={cx(
          "ui-Tabs-scroller",
          variant === "scrollable" && "ui-Tabs-scrollable",
          scrollerClassName,
        )}
      >
        <BaseTabs.List aria-label={label} className="ui-Tabs-list">
          {children}
        </BaseTabs.List>
      </div>
    </BaseTabs.Root>
  );
}

export type TabProps = Omit<ComponentPropsWithRef<"button">, "value"> &
  DataAttributes & {
    icon?: ReactNode;
    /** Beside the text, unless it goes above. */
    iconPosition?: "top" | "start";
    label?: ReactNode;
    value: unknown;
  };

export function Tab({
  className,
  disabled = false,
  icon,
  iconPosition = "top",
  label,
  value,
  ...rest
}: TabProps): React.JSX.Element {
  const hasIcon = icon != undefined && icon !== false;
  const hasLabel = label != undefined && label !== "";
  return (
    <BaseTabs.Tab
      {...rest}
      value={value}
      disabled={disabled}
      className={({ active }) =>
        cx(
          "ui-ButtonBase",
          "ui-Tab",
          hasIcon && hasLabel && "ui-Tab-labelIcon",
          hasIcon && hasLabel && `ui-Tab-icon-${iconPosition}`,
          active && "ui-selected",
          disabled && "ui-disabled",
          className,
        )
      }
    >
      {hasIcon && (hasLabel ? <span className="ui-Tab-icon">{icon}</span> : icon)}
      {label}
    </BaseTabs.Tab>
  );
}
