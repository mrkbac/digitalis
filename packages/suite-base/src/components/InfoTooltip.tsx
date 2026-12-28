// SPDX-License-Identifier: MPL-2.0

import { useState } from "react";

import { Tooltip, TooltipProps, useClickAway } from "@digitalis/suite-base/ui";

type Props = {
  /** The explanation */
  title: TooltipProps["title"];
  /** What the reader points at: text, an ⓘ icon */
  children: React.ReactNode;
  className?: string;
  /** Accessible name, when the children are only an icon */
  "aria-label"?: string;
  placement?: TooltipProps["placement"];
  arrow?: boolean;
};

/**
 * An explanation behind an ⓘ. Hover or focus shows it, like any tooltip; a click or tap shows it
 * too, so it works on a phone, where there is no hover. A click elsewhere or Escape hides it.
 * A click on it does nothing else: it may sit in a clickable row.
 */
export function InfoTooltip({
  title,
  children,
  className,
  "aria-label": ariaLabel,
  placement,
  arrow,
}: Props): React.JSX.Element {
  const [open, setOpen] = useState(false);
  const hide = () => {
    setOpen(false);
  };
  const clickAway = useClickAway<HTMLSpanElement>(open ? hide : undefined);
  return (
    <Tooltip
      title={title}
      open={open}
      placement={placement}
      arrow={arrow}
      onOpen={() => {
        setOpen(true);
      }}
      onClose={hide}
      // The explanation describes the trigger, which keeps its own name (text or aria-label)
      describeChild
      // A tap opens it (onClick), and it stays until the next tap elsewhere
      disableTouchListener
    >
      <span
        ref={clickAway.ref}
        className={className}
        role="button"
        tabIndex={0}
        aria-label={ariaLabel}
        aria-expanded={open}
        onClick={(event) => {
          // Explains the row it sits in, e.g. a settings node: a tap must not also toggle it
          event.stopPropagation();
          clickAway.onClick();
          setOpen(true);
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            setOpen((current) => !current);
          } else if (event.key === "Escape" && open) {
            event.stopPropagation();
            hide();
          }
        }}
      >
        {children}
      </span>
    </Tooltip>
  );
}
