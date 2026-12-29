// SPDX-License-Identifier: MPL-2.0

import { Accordion as BaseAccordion } from "@base-ui/react/accordion";
import { Collapsible } from "@base-ui/react/collapsible";
import cx from "clsx";
import type { ComponentPropsWithRef, ReactNode } from "react";

import "./Collapse.css";

/** Slides its children open and shut. They are gone while it is shut. */
export function Collapse({
  children,
  className,
  in: isIn,
}: {
  children?: ReactNode;
  className?: string;
  in: boolean;
}): React.JSX.Element {
  return (
    <Collapsible.Root open={isIn}>
      <Collapsible.Panel className={cx("ui-Collapse", className)}>{children}</Collapsible.Panel>
    </Collapsible.Root>
  );
}

/** A section with a title that opens and shuts it. Everything outside of AccordionDetails stays. */
export function Accordion({
  children,
  className,
  defaultExpanded = false,
}: {
  children?: ReactNode;
  className?: string;
  defaultExpanded?: boolean;
}): React.JSX.Element {
  return (
    <BaseAccordion.Root defaultValue={defaultExpanded ? [0] : []}>
      <BaseAccordion.Item value={0} className={cx("ui-Accordion", className)}>
        {children}
      </BaseAccordion.Item>
    </BaseAccordion.Root>
  );
}

export function AccordionSummary({
  children,
  className,
  expandIcon,
  ...rest
}: ComponentPropsWithRef<"button"> & { expandIcon?: ReactNode }): React.JSX.Element {
  return (
    <BaseAccordion.Trigger {...rest} className={cx("ui-AccordionSummary", className)}>
      <span className="ui-AccordionSummary-content">{children}</span>
      <span className="ui-AccordionSummary-expandIconWrapper">{expandIcon}</span>
    </BaseAccordion.Trigger>
  );
}

export function AccordionDetails({
  children,
  className,
}: {
  children?: ReactNode;
  className?: string;
}): React.JSX.Element {
  return (
    <BaseAccordion.Panel className="ui-Collapse">
      <div className={cx("ui-AccordionDetails", className)}>{children}</div>
    </BaseAccordion.Panel>
  );
}
