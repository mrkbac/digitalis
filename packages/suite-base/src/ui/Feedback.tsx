// SPDX-License-Identifier: MPL-2.0

import cx from "clsx";
import {
  type ComponentPropsWithRef,
  type CSSProperties,
  type HTMLAttributes,
  type KeyboardEvent,
  type MouseEvent,
  type ReactElement,
  type ReactNode,
  type SyntheticEvent,
  useEffect,
  useRef,
} from "react";

import { SvgIcon } from "@digitalis/theme";
import {
  CloseIcon,
  ErrorIcon,
  InfoIcon,
  SuccessIcon,
  WarningIcon,
} from "@digitalis/theme/src/icons";

import { ButtonBase, IconButton } from "./Buttons";
import { Paper, type PaperProps } from "./Paper";
import { Portal } from "./Popover";
import { Typography, type TypographyProps } from "./Typography";
import type { Color, StatusColor } from "./shared";
import "./Feedback.css";

const STATUS_ICONS = {
  error: <ErrorIcon fontSize="small" />,
  info: <InfoIcon fontSize="small" />,
  success: <SuccessIcon fontSize="small" />,
  warning: <WarningIcon fontSize="small" />,
};

/** A message in the page. The tint and the icon carry the status; the text stays readable. */
export function Alert({
  action,
  children,
  className,
  closeText = "Close",
  onClose,
  severity = "success",
  variant = "standard",
  ...rest
}: Omit<PaperProps, "variant"> & {
  action?: ReactNode;
  closeText?: string;
  /** Shows a button to close it. */
  onClose?: (event: MouseEvent<HTMLElement>) => void;
  severity?: StatusColor;
  variant?: "standard" | "outlined";
}): React.JSX.Element {
  return (
    <Paper
      role="alert"
      elevation={0}
      {...rest}
      className={cx("ui-Alert", `ui-Alert-${variant}`, `ui-Alert-${severity}`, className)}
    >
      <div className="ui-Alert-icon">{STATUS_ICONS[severity]}</div>
      <div className="ui-Alert-message">{children}</div>
      {action != undefined ? (
        <div className="ui-Alert-action">{action}</div>
      ) : (
        onClose && (
          <div className="ui-Alert-action">
            <IconButton
              size="small"
              color="inherit"
              aria-label={closeText}
              title={closeText}
              onClick={onClose}
            >
              <CloseIcon fontSize="small" />
            </IconButton>
          </div>
        )
      )}
    </Paper>
  );
}

export function AlertTitle({ className, ...rest }: TypographyProps): React.JSX.Element {
  return <Typography gutterBottom {...rest} className={cx("ui-AlertTitle", className)} />;
}

export type ChipProps = Omit<ComponentPropsWithRef<"div">, "color" | "children"> & {
  /** Reacts to the pointer, even without `onClick`. */
  clickable?: boolean;
  color?: Color | "default";
  deleteIcon?: ReactElement<{ className?: string; onClick?: (event: MouseEvent) => void }>;
  disabled?: boolean;
  icon?: ReactNode;
  label?: ReactNode;
  /** Shows an × for it. Backspace and Delete do the same. */
  onDelete?: (event: SyntheticEvent) => void;
  size?: "small" | "medium";
  variant?: "filled" | "outlined";
};

export function Chip({
  className,
  clickable: clickableProp,
  color = "default",
  deleteIcon,
  disabled = false,
  icon,
  label,
  onClick,
  onDelete,
  onKeyDown,
  size = "medium",
  variant = "filled",
  ...rest
}: ChipProps): React.JSX.Element {
  const isClickable = clickableProp ?? onClick != undefined;
  const props: HTMLAttributes<any> = {
    ...rest,
    onClick,
    onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => {
      onKeyDown?.(event);
      if (
        onDelete &&
        event.target === event.currentTarget &&
        (event.key === "Backspace" || event.key === "Delete")
      ) {
        event.preventDefault();
        onDelete(event);
      }
    },
    className: cx(
      "ui-Chip",
      `ui-Chip-${size}`,
      `ui-Chip-${variant}`,
      color !== "default" && `ui-Chip-${color}`,
      isClickable && "ui-Chip-clickable",
      disabled && "ui-disabled",
      className,
    ),
    children: (
      <>
        {icon != undefined && <span className="ui-Chip-icon">{icon}</span>}
        <span className="ui-Chip-label">{label}</span>
        {onDelete && (
          // For the pointer; the keyboard has Delete and Backspace
          <span
            aria-hidden
            className="ui-Chip-deleteIcon"
            data-testid="chip-delete"
            onClick={(event) => {
              event.stopPropagation();
              onDelete(event);
            }}
          >
            {deleteIcon ?? <DeleteIcon />}
          </span>
        )}
      </>
    ),
  };
  return isClickable || onDelete ? (
    <ButtonBase component="div" role="button" disabled={disabled} {...props} />
  ) : (
    <div {...props} aria-disabled={disabled ? true : undefined} />
  );
}

function DeleteIcon() {
  return (
    <svg viewBox="0 0 24 24">
      <path d="M12 2C6.47 2 2 6.47 2 12s4.47 10 10 10 10-4.47 10-10S17.53 2 12 2m5 13.59L15.59 17 12 13.41 8.41 17 7 15.59 10.59 12 7 8.41 8.41 7 12 10.59 15.59 7 17 8.41 13.41 12z" />
    </svg>
  );
}

export type BadgeProps = Omit<ComponentPropsWithRef<"span">, "color"> & {
  badgeContent?: ReactNode;
  classes?: { badge?: string };
  color?: Color;
  invisible?: boolean;
  variant?: "standard" | "dot";
};

/** A count or a dot at the corner of its children. */
export function Badge({
  badgeContent,
  children,
  className,
  classes,
  color,
  invisible,
  variant = "standard",
  ...rest
}: BadgeProps): React.JSX.Element {
  const isInvisible =
    invisible ?? (variant !== "dot" && (badgeContent == undefined || badgeContent === 0));
  return (
    <span {...rest} className={cx("ui-Badge", className)}>
      {children}
      <span
        className={cx(
          "ui-Badge-badge",
          `ui-Badge-${variant}`,
          color && `ui-Badge-${color}`,
          isInvisible && "ui-Badge-invisible",
          classes?.badge,
        )}
      >
        {variant === "dot"
          ? undefined
          : typeof badgeContent === "number" && badgeContent > 99
            ? "99+"
            : badgeContent}
      </span>
    </span>
  );
}

export function Avatar({
  alt,
  children,
  className,
  src,
  ...rest
}: ComponentPropsWithRef<"div"> & { alt?: string; src?: string }): React.JSX.Element {
  return (
    <div {...rest} className={cx("ui-Avatar", className)}>
      {src != undefined && src !== "" ? (
        <img className="ui-Avatar-img" src={src} alt={alt} />
      ) : (
        (children ?? (
          <SvgIcon className="ui-Avatar-fallback">
            <path d="M12 12c2.21 0 4-1.79 4-4s-1.79-4-4-4-4 1.79-4 4 1.79 4 4 4m0 2c-2.67 0-8 1.34-8 4v2h16v-2c0-2.66-5.33-4-8-4" />
          </SvgIcon>
        ))
      )}
    </div>
  );
}

/** A ring: how far it is, or that it is busy. */
export function CircularProgress({
  className,
  color = "primary",
  size = 40,
  style,
  thickness = 3.6,
  value,
  variant = "indeterminate",
  ...rest
}: Omit<ComponentPropsWithRef<"span">, "color"> & {
  color?: Color | "inherit";
  size?: number | string;
  thickness?: number;
  /** 0 to 100. */
  value?: number;
  variant?: "determinate" | "indeterminate";
}): React.JSX.Element {
  const radius = (44 - thickness) / 2;
  const length = 2 * Math.PI * radius;
  const isDeterminate = variant === "determinate";
  return (
    <span
      role="progressbar"
      aria-valuenow={isDeterminate ? Math.round(value ?? 0) : undefined}
      {...rest}
      style={{ width: size, height: size, ...style }}
      className={cx(
        "ui-CircularProgress",
        `ui-CircularProgress-${variant}`,
        `ui-color-${color}`,
        className,
      )}
    >
      <svg viewBox="22 22 44 44">
        <circle
          cx={44}
          cy={44}
          r={radius}
          fill="none"
          stroke="currentColor"
          strokeWidth={thickness}
          style={
            isDeterminate
              ? {
                  strokeDasharray: length.toFixed(3),
                  strokeDashoffset: `${(((100 - (value ?? 0)) / 100) * length).toFixed(3)}px`,
                }
              : undefined
          }
        />
      </svg>
    </span>
  );
}

export function LinearProgress({
  className,
  value,
  variant = "indeterminate",
  ...rest
}: ComponentPropsWithRef<"span"> & {
  /** 0 to 100. */
  value?: number;
  variant?: "determinate" | "indeterminate";
}): React.JSX.Element {
  const isDeterminate = variant === "determinate";
  return (
    <span
      role="progressbar"
      aria-valuenow={isDeterminate ? Math.round(value ?? 0) : undefined}
      aria-valuemin={isDeterminate ? 0 : undefined}
      aria-valuemax={isDeterminate ? 100 : undefined}
      {...rest}
      className={cx("ui-LinearProgress", `ui-LinearProgress-${variant}`, className)}
    >
      <span
        className="ui-LinearProgress-bar"
        style={isDeterminate ? { transform: `translateX(${(value ?? 0) - 100}%)` } : undefined}
      />
    </span>
  );
}

/** Stands in for a line of text that is loading. */
export function Skeleton({
  animation = "pulse",
  className,
  style,
  width,
  ...rest
}: ComponentPropsWithRef<"span"> & {
  animation?: "pulse" | "wave" | false;
  width?: CSSProperties["width"];
}): React.JSX.Element {
  return (
    <span
      {...rest}
      style={{ width, ...style }}
      className={cx("ui-Skeleton", animation !== false && `ui-Skeleton-${animation}`, className)}
    />
  );
}

/** A message over the bottom of the page that goes away by itself. */
export function Snackbar({
  autoHideDuration,
  children,
  onClose,
  open,
}: {
  autoHideDuration: number;
  children: ReactNode;
  onClose: () => void;
  open: boolean;
}): React.JSX.Element | undefined {
  const latest = useRef(onClose);
  useEffect(() => {
    latest.current = onClose;
  });
  useEffect(() => {
    if (!open) {
      return;
    }
    const timer = setTimeout(() => {
      latest.current();
    }, autoHideDuration);
    return () => {
      clearTimeout(timer);
    };
  }, [autoHideDuration, open]);
  return open ? (
    <Portal>
      <div className="ui-Snackbar">{children}</div>
    </Portal>
  ) : undefined;
}
