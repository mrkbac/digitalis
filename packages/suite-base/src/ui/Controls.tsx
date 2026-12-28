// SPDX-License-Identifier: MPL-2.0

import { Slider as BaseSlider } from "@base-ui/react/slider";
import cx from "clsx";
import {
  type ComponentPropsWithRef,
  createContext,
  type InputHTMLAttributes,
  type ReactNode,
  type Ref,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";

import { useForkRef } from "./hooks";
import type { Color, DataAttributes } from "./shared";
import "./Controls.css";

type ToggleProps = Omit<
  ComponentPropsWithRef<"span">,
  "color" | "defaultChecked" | "defaultValue" | "onChange"
> & {
  checked?: boolean;
  color?: Color;
  defaultChecked?: boolean;
  disabled?: boolean;
  id?: string;
  name?: string;
  onChange?: (event: React.ChangeEvent<HTMLInputElement>, checked: boolean) => void;
  size?: "small" | "medium";
  slotProps?: { input?: InputHTMLAttributes<HTMLInputElement> & DataAttributes };
  value?: unknown;
};

/** The browser's own checkbox, invisible over an icon that shows its state. */
function NativeToggle({
  checked,
  children,
  color = "primary",
  defaultChecked,
  disabled = false,
  id,
  inputRef,
  name,
  onChange,
  size = "medium",
  slotProps,
  type,
  value,
  ...rest
}: ToggleProps & {
  inputRef?: Ref<HTMLInputElement>;
  type: "checkbox" | "radio";
}): React.JSX.Element {
  return (
    <span
      {...rest}
      className={cx(
        "ui-Toggle",
        `ui-Toggle-${size}`,
        `ui-Toggle-${color}`,
        disabled && "ui-disabled",
        rest.className,
      )}
    >
      <input
        checked={checked}
        defaultChecked={defaultChecked}
        disabled={disabled}
        id={id}
        name={name}
        value={value as string | undefined}
        {...slotProps?.input}
        ref={inputRef}
        type={type}
        className="ui-Toggle-input"
        onChange={(event) => {
          onChange?.(event, event.target.checked);
        }}
      />
      {children}
    </span>
  );
}

export type CheckboxProps = Omit<ToggleProps, "children"> & {
  checkedIcon?: ReactNode;
  icon?: ReactNode;
  /** Some of what it stands for is checked. */
  indeterminate?: boolean;
};

const ICONS = {
  empty: "M19 5v14H5V5zm0-2H5c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2",
  checked:
    "M19 3H5c-1.11 0-2 .9-2 2v14c0 1.1.89 2 2 2h14c1.11 0 2-.9 2-2V5c0-1.1-.89-2-2-2m-9 14l-5-5 1.41-1.41L10 14.17l7.59-7.59L19 8z",
  some: "M19 3H5c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2m-2 10H7v-2h10z",
  radio:
    "M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2m0 18c-4.42 0-8-3.58-8-8s3.58-8 8-8 8 3.58 8 8-3.58 8-8 8",
};

function Icon({ path }: { path: string }) {
  return (
    <svg className="ui-Toggle-icon" viewBox="0 0 24 24" aria-hidden>
      <path d={path} />
    </svg>
  );
}

export function Checkbox({
  checkedIcon,
  className,
  icon,
  indeterminate = false,
  ...rest
}: CheckboxProps): React.JSX.Element {
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (inputRef.current) {
      inputRef.current.indeterminate = indeterminate;
    }
  }, [indeterminate]);
  return (
    <NativeToggle
      {...rest}
      type="checkbox"
      inputRef={inputRef}
      className={cx("ui-Checkbox", className)}
    >
      <span className="ui-Toggle-off">{icon ?? <Icon path={ICONS.empty} />}</span>
      <span className="ui-Toggle-on">
        {indeterminate ? (
          <Icon path={ICONS.some} />
        ) : (
          (checkedIcon ?? <Icon path={ICONS.checked} />)
        )}
      </span>
    </NativeToggle>
  );
}

type RadioGroupState = {
  name?: string;
  value: unknown;
  onChange: (event: React.ChangeEvent<HTMLInputElement>, value: string) => void;
};
const RadioGroupContext = createContext<RadioGroupState | undefined>(undefined);

export function RadioGroup({
  className,
  defaultValue,
  name: nameProp,
  onChange,
  value: valueProp,
  ...rest
}: Omit<ComponentPropsWithRef<"div">, "defaultValue" | "onChange"> & {
  defaultValue?: unknown;
  name?: string;
  onChange?: (event: React.ChangeEvent<HTMLInputElement>, value: string) => void;
  value?: unknown;
}): React.JSX.Element {
  const [ownValue, setOwnValue] = useState(defaultValue);
  const value = valueProp ?? ownValue;
  // Makes it one stop for Tab, with arrow keys inside
  const ownName = useId();
  const name = nameProp ?? ownName;
  const state = useMemo<RadioGroupState>(
    () => ({
      name,
      value,
      onChange: (event, picked) => {
        setOwnValue(picked);
        onChange?.(event, picked);
      },
    }),
    [name, onChange, value],
  );
  return (
    <RadioGroupContext value={state}>
      <div role="radiogroup" {...rest} className={cx("ui-RadioGroup", className)} />
    </RadioGroupContext>
  );
}

export function Radio({
  className,
  ...rest
}: Omit<ToggleProps, "children" | "size">): React.JSX.Element {
  const group = useContext(RadioGroupContext);
  return (
    <NativeToggle
      name={group?.name}
      {...rest}
      type="radio"
      size="small"
      {...(group && {
        checked: String(group.value) === String(rest.value),
        onChange: (event: React.ChangeEvent<HTMLInputElement>) => {
          group.onChange(event, event.target.value);
        },
      })}
      className={cx("ui-Radio", className)}
    >
      <Icon path={ICONS.radio} />
      <span className="ui-Radio-dot" />
    </NativeToggle>
  );
}

export function Switch({
  className,
  slotProps,
  ...rest
}: Omit<ToggleProps, "children">): React.JSX.Element {
  return (
    <NativeToggle
      {...rest}
      slotProps={{ input: { role: "switch", ...slotProps?.input } }}
      type="checkbox"
      className={cx("ui-Switch", className)}
    >
      <span className="ui-Switch-track" />
      <span className="ui-Switch-thumb" />
    </NativeToggle>
  );
}

export type SliderProps = Omit<
  ComponentPropsWithRef<"div">,
  "defaultValue" | "onChange" | "children"
> & {
  defaultValue?: number;
  disabled?: boolean;
  /** The value in words, for screen readers. */
  getAriaValueText?: (value: number) => string;
  /** Points to snap to by eye, with a text below. */
  marks?: readonly { value: number; label?: ReactNode }[];
  max?: number;
  min?: number;
  onChange?: (event: Event, value: number) => void;
  /** When the pointer is lifted or a key pressed. */
  onChangeCommitted?: (event: Event, value: number) => void;
  size?: "small" | "medium";
  /** `null` for any value between `min` and `max`. */
  step?: number;
  value?: number;
  /** Shows the value over the thumb while it is used. */
  valueLabelDisplay?: "auto" | "off";
};

export function Slider({
  "aria-label": ariaLabel,
  "aria-labelledby": ariaLabelledBy,
  className,
  defaultValue,
  disabled = false,
  getAriaValueText,
  marks,
  max = 100,
  min = 0,
  onChange,
  onChangeCommitted,
  ref,
  size = "medium",
  step = 1,
  value,
  valueLabelDisplay = "off",
  ...rest
}: SliderProps): React.JSX.Element {
  const [ownValue, setOwnValue] = useState(defaultValue ?? min);
  const current = value ?? ownValue;
  const rootRef = useForkRef(ref);
  return (
    <BaseSlider.Root
      {...rest}
      ref={rootRef}
      disabled={disabled}
      max={max}
      min={min}
      step={step}
      value={current}
      onValueChange={(next, details) => {
        setOwnValue(next);
        onChange?.(details.event, next);
      }}
      onValueCommitted={(next, details) => {
        onChangeCommitted?.(details.event, next);
      }}
      className={cx(
        "ui-Slider",
        size === "small" && "ui-Slider-small",
        marks?.some((mark) => mark.label != undefined) === true && "ui-Slider-marked",
        disabled && "ui-disabled",
        className,
      )}
    >
      <BaseSlider.Control className="ui-Slider-control">
        <BaseSlider.Track className="ui-Slider-rail">
          <BaseSlider.Indicator className="ui-Slider-track" />
          {marks?.map((mark, index) => {
            const left = `${((mark.value - min) / (max - min)) * 100}%`;
            return [
              <span
                key={`mark-${mark.value}`}
                className={cx("ui-Slider-mark", mark.value <= current && "ui-active")}
                style={{ left }}
              />,
              mark.label != undefined && (
                <span
                  key={`label-${mark.value}`}
                  aria-hidden
                  data-index={index}
                  className={cx("ui-Slider-markLabel", mark.value <= current && "ui-active")}
                  style={{ left }}
                >
                  {mark.label}
                </span>
              ),
            ];
          })}
          <BaseSlider.Thumb
            aria-label={ariaLabel}
            aria-labelledby={ariaLabelledBy}
            getAriaValueText={getAriaValueText && ((_text, shown) => getAriaValueText(shown))}
            className="ui-Slider-thumb"
          >
            {valueLabelDisplay === "auto" && (
              <span aria-hidden className="ui-Slider-valueLabel">
                {current}
              </span>
            )}
          </BaseSlider.Thumb>
        </BaseSlider.Track>
      </BaseSlider.Control>
    </BaseSlider.Root>
  );
}
