// SPDX-License-Identifier: MPL-2.0

import cx from "clsx";
import {
  type ComponentPropsWithRef,
  createContext,
  type CSSProperties,
  type ElementType,
  type InputHTMLAttributes,
  type LabelHTMLAttributes,
  type MouseEvent,
  type ReactNode,
  type Ref,
  type TextareaHTMLAttributes,
  useContext,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
} from "react";

import { Select, type SelectProps } from "./Select";
import { Typography } from "./Typography";
import { useForkRef } from "./hooks";
import type { DataAttributes } from "./shared";
import "./Inputs.css";

type Field = HTMLInputElement | HTMLTextAreaElement;
export type InputVariant = "standard" | "filled" | "outlined";

type FormControlState = {
  disabled?: boolean;
  error?: boolean;
  required?: boolean;
  size?: "small" | "medium";
};
const FormControlContext = createContext<FormControlState | undefined>(undefined);

export type HtmlInputProps = Omit<
  InputHTMLAttributes<any> & TextareaHTMLAttributes<any>,
  "color" | "size"
> &
  DataAttributes & {
    ref?: Ref<any>;
    // An `inputComponent` can take props of its own
    [name: string]: any;
  };

export type InputBaseProps = Omit<
  ComponentPropsWithRef<"div">,
  | "onChange"
  | "onFocus"
  | "onBlur"
  | "onKeyDown"
  | "onKeyUp"
  | "onSelect"
  | "onPaste"
  | "defaultValue"
> &
  Pick<
    InputHTMLAttributes<Field>,
    | "autoComplete"
    | "autoFocus"
    | "disabled"
    | "inputMode"
    | "name"
    | "placeholder"
    | "readOnly"
    | "required"
    | "type"
    | "defaultValue"
    | "onChange"
    | "onFocus"
    | "onBlur"
    | "onKeyDown"
    | "onKeyUp"
    | "onSelect"
    | "onPaste"
  > & {
    value?: unknown;
    disableUnderline?: boolean;
    endAdornment?: ReactNode;
    error?: boolean;
    /** Looks focused, for a field that is filled in elsewhere. */
    focused?: boolean;
    fullWidth?: boolean;
    inputComponent?: ElementType;
    inputProps?: HtmlInputProps;
    inputRef?: Ref<any>;
    /** Lines until it scrolls. */
    maxRows?: number;
    minRows?: number;
    multiline?: boolean;
    rows?: number;
    size?: "small" | "medium";
    slotProps?: { input?: HtmlInputProps };
    startAdornment?: ReactNode;
    variant?: InputVariant | "plain";
  };

/** A text field without a label. "plain" leaves the look to its surroundings. */
export function InputBase({
  autoComplete,
  autoFocus,
  className,
  defaultValue,
  disableUnderline: _disableUnderline,
  disabled: disabledProp,
  endAdornment,
  error: errorProp,
  focused = false,
  fullWidth = false,
  id,
  inputComponent,
  inputMode,
  inputProps,
  inputRef,
  maxRows,
  minRows,
  multiline = false,
  name,
  onBlur,
  onChange,
  onClick,
  onFocus,
  onKeyDown,
  onKeyUp,
  onPaste,
  onSelect,
  placeholder,
  readOnly,
  required,
  rows,
  size: sizeProp,
  slotProps,
  startAdornment,
  type = "text",
  value,
  variant = "plain",
  ...rest
}: InputBaseProps): React.JSX.Element {
  const form = useContext(FormControlContext);
  const disabled = disabledProp ?? form?.disabled ?? false;
  const error = errorProp ?? form?.error ?? false;
  const size = sizeProp ?? form?.size ?? "medium";
  const fieldRef = useRef<Field>(null);
  const htmlInput = { ...inputProps, ...slotProps?.input };
  const ref = useForkRef(fieldRef, inputRef, htmlInput.ref);
  useTextHeight(fieldRef, multiline && rows == undefined, value ?? defaultValue);
  const Input = inputComponent ?? (multiline ? "textarea" : "input");
  const minLines = rows ?? minRows ?? 1;
  return (
    <div
      {...rest}
      className={cx(
        "ui-InputBase",
        variant === "standard" && "ui-Input",
        variant === "filled" && "ui-FilledInput",
        variant === "outlined" && "ui-OutlinedInput",
        size === "small" && "ui-InputBase-sizeSmall",
        form && "ui-InputBase-formControl",
        fullWidth && "ui-fullWidth",
        multiline && "ui-InputBase-multiline",
        isShown(startAdornment) && "ui-InputBase-adornedStart",
        isShown(endAdornment) && "ui-InputBase-adornedEnd",
        focused && "ui-focused",
        error && "ui-error",
        disabled && "ui-disabled",
        className,
      )}
      onClick={(event: MouseEvent<HTMLDivElement>) => {
        // The space around the text belongs to the field
        if (event.target === event.currentTarget) {
          fieldRef.current?.focus();
        }
        onClick?.(event);
      }}
    >
      {startAdornment}
      <Input
        aria-invalid={error}
        autoComplete={autoComplete}
        autoFocus={autoFocus}
        defaultValue={defaultValue}
        disabled={disabled}
        id={id}
        inputMode={inputMode}
        name={name}
        onBlur={onBlur}
        onChange={onChange}
        onFocus={onFocus}
        onKeyDown={onKeyDown}
        onKeyUp={onKeyUp}
        onPaste={onPaste}
        onSelect={onSelect}
        placeholder={placeholder}
        readOnly={readOnly}
        required={required ?? form?.required}
        type={multiline ? undefined : type}
        value={value as string | undefined}
        {...(multiline && { rows: minLines })}
        {...htmlInput}
        {...(multiline && {
          style: {
            "--min-lines": minLines,
            "--max-lines": rows ?? maxRows,
            ...htmlInput.style,
          } as CSSProperties,
        })}
        ref={ref}
        className={cx("ui-InputBase-input", htmlInput.className)}
      />
      {endAdornment}
    </div>
  );
}

const HAS_FIELD_SIZING =
  typeof CSS !== "undefined" && "supports" in CSS && CSS.supports("field-sizing", "content");

/** For browsers without `field-sizing: content`, which Inputs.css uses. */
function useTextHeight(
  ref: React.RefObject<Field | null>,
  isEnabled: boolean,
  value: unknown,
): void {
  useLayoutEffect(() => {
    const field = ref.current;
    if (!isEnabled || HAS_FIELD_SIZING || !field) {
      return;
    }
    field.style.height = "0";
    field.style.height = `${field.scrollHeight}px`;
  }, [isEnabled, ref, value]);
}

/** Whether React draws anything for it. */
const isShown = (node: ReactNode) => node != undefined && node !== false && node !== "";

export function InputAdornment({
  className,
  position,
  children,
  ...rest
}: ComponentPropsWithRef<"div"> & { position: "start" | "end" }): React.JSX.Element {
  return (
    <div {...rest} className={cx("ui-InputAdornment", `ui-InputAdornment-${position}`, className)}>
      {typeof children === "string" ? (
        <Typography color="textSecondary">{children}</Typography>
      ) : (
        children
      )}
    </div>
  );
}

export type FormControlProps = Omit<ComponentPropsWithRef<"div">, "color"> &
  FormControlState & { fullWidth?: boolean };

/** Holds a label, a field and its help together. */
export function FormControl({
  className,
  disabled,
  error,
  fullWidth = false,
  required,
  size,
  ...rest
}: FormControlProps): React.JSX.Element {
  const state = useMemo(
    () => ({ disabled, error, required, size }),
    [disabled, error, required, size],
  );
  return (
    <FormControlContext value={state}>
      <div {...rest} className={cx("ui-FormControl", fullWidth && "ui-fullWidth", className)} />
    </FormControlContext>
  );
}

export function FormLabel({
  children,
  className,
  component: Component = "label",
  ...rest
}: LabelHTMLAttributes<HTMLLabelElement> & { component?: ElementType }): React.JSX.Element {
  const form = useContext(FormControlContext);
  return (
    <Component
      {...rest}
      className={cx(
        "ui-FormLabel",
        form?.error === true && "ui-error",
        form?.disabled === true && "ui-disabled",
        className,
      )}
    >
      {children}
      {form?.required === true && <span aria-hidden> *</span>}
    </Component>
  );
}

export function FormHelperText({
  className,
  error,
  ...rest
}: ComponentPropsWithRef<"p"> & { error?: boolean }): React.JSX.Element {
  const form = useContext(FormControlContext);
  return (
    <p
      {...rest}
      className={cx(
        "ui-FormHelperText",
        (error ?? form?.error) === true && "ui-error",
        form?.disabled === true && "ui-disabled",
        className,
      )}
    />
  );
}

/** A checkbox, radio button or switch, and its text. */
export function FormControlLabel({
  className,
  control,
  disableTypography = false,
  disabled: disabledProp,
  label,
  ...rest
}: Omit<LabelHTMLAttributes<HTMLLabelElement>, "onChange"> & {
  control: React.ReactElement<any>;
  disableTypography?: boolean;
  disabled?: boolean;
  label: ReactNode;
  /** For a Radio. */
  value?: unknown;
  checked?: boolean;
  onChange?: (event: React.ChangeEvent<HTMLInputElement>, checked: boolean) => void;
}): React.JSX.Element {
  const { value, checked, onChange, ...labelProps } = rest;
  const disabled = disabledProp ?? control.props.disabled === true;
  const { type: Control, props } = control as { type: ElementType; props: object };
  return (
    <label
      {...labelProps}
      className={cx("ui-FormControlLabel", disabled && "ui-disabled", className)}
    >
      <Control
        {...(value !== undefined && { value })}
        {...(checked !== undefined && { checked })}
        {...(onChange && { onChange })}
        {...props}
        disabled={disabled}
      />
      {disableTypography ? label : <Typography component="span">{label}</Typography>}
    </label>
  );
}

export type TextFieldProps = Omit<
  InputBaseProps,
  | "inputProps"
  | "slotProps"
  | "startAdornment"
  | "endAdornment"
  | "inputComponent"
  | "variant"
  | "ref"
> & {
  /** The options of a `select`: MenuItems. */
  children?: ReactNode;
  helperText?: ReactNode;
  label?: ReactNode;
  ref?: Ref<HTMLDivElement>;
  /** Picks from a list instead of typing. */
  select?: boolean;
  slotProps?: {
    htmlInput?: HtmlInputProps;
    input?: Partial<Omit<InputBaseProps, "variant">>;
    select?: Partial<SelectProps<any>>;
  };
  spellCheck?: boolean;
  variant?: InputVariant;
};

/** A field with its label above and its help below. */
export function TextField({
  children,
  className,
  disabled,
  error = false,
  fullWidth = false,
  helperText,
  id: idProp,
  label,
  ref,
  required = false,
  select = false,
  size = "medium",
  slotProps,
  spellCheck,
  style,
  title,
  variant = "outlined",
  ...rest
}: TextFieldProps): React.JSX.Element {
  const ownId = useId();
  const id = idProp ?? ownId;
  const labelId = label != undefined && label !== "" ? `${id}-label` : undefined;
  const helpId = helperText != undefined && helperText !== "" ? `${id}-help` : undefined;
  // Attributes of the whole; everything else is the field's
  const outer: Record<string, unknown> = {};
  const field: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(rest)) {
    (/^(data-|aria-|onMouse|onPointer|onClick|onDoubleClick|onContextMenu|role$|hidden$)/.test(name)
      ? outer
      : field)[name] = value;
  }
  return (
    <FormControl
      {...outer}
      ref={ref}
      disabled={disabled}
      error={error}
      fullWidth={fullWidth}
      required={required}
      size={size}
      style={style}
      title={title}
      className={cx("ui-TextField", className)}
    >
      {labelId != undefined && (
        <FormLabel id={labelId} htmlFor={id}>
          {label}
        </FormLabel>
      )}
      {select ? (
        <Select
          {...field}
          {...slotProps?.select}
          id={id}
          labelId={labelId}
          value={rest.value}
          onChange={rest.onChange as unknown as SelectProps<unknown>["onChange"]}
          aria-describedby={helpId}
          disabled={disabled}
          error={error}
          size={size}
          variant={variant}
          fullWidth={fullWidth}
        >
          {children}
        </Select>
      ) : (
        <InputBase
          {...field}
          size={size}
          {...slotProps?.input}
          id={id}
          fullWidth={fullWidth}
          variant={variant}
          slotProps={{
            input: { spellCheck, "aria-describedby": helpId, ...slotProps?.htmlInput },
          }}
        />
      )}
      {helpId != undefined && <FormHelperText id={helpId}>{helperText}</FormHelperText>}
    </FormControl>
  );
}
