/** @jest-environment jsdom */
// SPDX-License-Identifier: MPL-2.0

import { fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import userEvent from "@testing-library/user-event";
import { useState } from "react";

import {
  Autocomplete,
  type AutocompleteProps,
  Button,
  Checkbox,
  Chip,
  FormControl,
  FormControlLabel,
  FormLabel,
  InputBase,
  Radio,
  RadioGroup,
  Slider,
  Tab,
  Tabs,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
} from ".";

describe("Button", () => {
  it("is a link with an address, and works with the keyboard as another element", async () => {
    const onClick = vi.fn();
    render(
      <>
        <Button href="/docs" target="_blank">
          Guide
        </Button>
        <Button component="div" onClick={onClick}>
          Row
        </Button>
      </>,
    );
    expect(screen.getByRole("link", { name: "Guide" })).toHaveAttribute("href", "/docs");
    screen.getByRole("button", { name: "Row" }).focus();
    await userEvent.keyboard("{Enter} ");
    expect(onClick).toHaveBeenCalledTimes(2);
  });
});

describe("ToggleButtonGroup", () => {
  it("reports the picked value, and null for the selected one", async () => {
    const onChange = vi.fn();
    render(
      <ToggleButtonGroup
        value="2d"
        onChange={(_event, value) => {
          onChange(value);
        }}
      >
        <ToggleButton value="2d">2D</ToggleButton>
        <ToggleButton value="3d">3D</ToggleButton>
      </ToggleButtonGroup>,
    );
    expect(screen.getByText("2D")).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(screen.getByText("3D"));
    await userEvent.click(screen.getByText("2D"));
    expect(onChange.mock.calls).toEqual([["3d"], [null]]);
  });
});

describe("Checkbox and Radio", () => {
  it("toggles from its label and shows a mixed state", async () => {
    const onChange = vi.fn();
    render(
      <FormControlLabel
        label="Grid"
        control={
          <Checkbox
            checked={false}
            indeterminate
            onChange={(_event, checked) => {
              onChange(checked);
            }}
          />
        }
      />,
    );
    expect(screen.getByRole<HTMLInputElement>("checkbox").indeterminate).toBe(true);
    await userEvent.click(screen.getByText("Grid"));
    expect(onChange).toHaveBeenCalledExactlyOnceWith(true);
  });

  it("checks one radio button of a group", async () => {
    render(
      <RadioGroup defaultValue="a">
        <FormControlLabel value="a" label="A" control={<Radio />} />
        <FormControlLabel value="b" label="B" control={<Radio />} />
      </RadioGroup>,
    );
    expect(screen.getByLabelText("A")).toBeChecked();
    await userEvent.click(screen.getByLabelText("B"));
    expect(screen.getByLabelText("A")).not.toBeChecked();
    expect(screen.getByLabelText("B")).toBeChecked();
  });
});

describe("Slider", () => {
  it("moves by its step and stops at the end", async () => {
    const onChange = vi.fn();
    render(
      <Slider
        aria-label="Opacity"
        defaultValue={8}
        max={10}
        step={2}
        onChange={(_event, value) => {
          onChange(value);
        }}
      />,
    );
    await userEvent.tab();
    expect(screen.getByRole("slider", { name: "Opacity" })).toHaveFocus();
    await userEvent.keyboard("{ArrowRight}{ArrowRight}");
    expect(onChange.mock.calls).toEqual([[10]]);
  });
});

describe("Tabs", () => {
  it("reports the picked tab and marks the shown one", async () => {
    const onChange = vi.fn();
    render(
      <Tabs
        value="topics"
        onChange={(_event, value) => {
          onChange(value);
        }}
      >
        <Tab value="topics" label="Topics" />
        <Tab value="events" label="Events" />
      </Tabs>,
    );
    expect(screen.getByRole("tab", { name: "Topics" })).toHaveAttribute("aria-selected", "true");
    await userEvent.click(screen.getByRole("tab", { name: "Events" }));
    expect(onChange).toHaveBeenCalledExactlyOnceWith("events");
  });
});

describe("Chip", () => {
  it("is removed by its button and by the Delete key", async () => {
    const onDelete = vi.fn();
    render(<Chip label="/tf" onDelete={onDelete} />);
    await userEvent.click(screen.getByTestId("chip-delete"));
    screen.getByRole("button").focus();
    await userEvent.keyboard("{Delete}");
    expect(onDelete).toHaveBeenCalledTimes(2);
  });
});

describe("Fields", () => {
  it("connects a text field with its label and help", () => {
    render(<TextField label="Name" helperText="Shown in the list" error />);
    const input = screen.getByRole("textbox", { name: "Name" });
    expect(input).toHaveAccessibleDescription("Shown in the list");
    expect(input).toBeInvalid();
  });

  it("takes the state of the FormControl around it", () => {
    render(
      <FormControl disabled required>
        <FormLabel htmlFor="name">Name</FormLabel>
        <InputBase id="name" />
      </FormControl>,
    );
    expect(screen.getByRole("textbox")).toBeDisabled();
    expect(screen.getByRole("textbox")).toBeRequired();
  });
});

describe("Autocomplete", () => {
  const TOPICS = ["/LIDAR_TOP", "/CAM_FRONT", "/CAM_BACK"];
  function Topics(props: Partial<AutocompleteProps<string>> & { onPick: (value: any) => void }) {
    const { onPick, ...rest } = props;
    const [value, setValue] = useState<string | null>(null);
    return (
      <Autocomplete
        options={TOPICS}
        value={value}
        onChange={(_event, picked) => {
          setValue(picked);
          onPick(picked);
        }}
        renderInput={(params) => <TextField {...params} label="Topic" />}
        {...rest}
      />
    );
  }

  it("filters while typing and picks with the keyboard", async () => {
    const onPick = vi.fn();
    render(<Topics onPick={onPick} />);
    const input = screen.getByRole("combobox");
    await userEvent.type(input, "cam");
    expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual([
      "/CAM_FRONT",
      "/CAM_BACK",
    ]);
    await userEvent.keyboard("{ArrowDown}{ArrowDown}{Enter}");
    expect(onPick).toHaveBeenCalledExactlyOnceWith("/CAM_BACK");
    expect(input).toHaveValue("/CAM_BACK");
    expect(screen.queryByRole("option")).not.toBeInTheDocument();
  });

  it("picks the first option on Enter with autoHighlight", async () => {
    const onPick = vi.fn();
    render(<Topics onPick={onPick} autoHighlight />);
    await userEvent.type(screen.getByRole("combobox"), "lid{Enter}");
    expect(onPick).toHaveBeenCalledExactlyOnceWith("/LIDAR_TOP");
  });

  it("drops a text that is no option when it loses the focus", async () => {
    const onPick = vi.fn();
    render(<Topics onPick={onPick} />);
    const input = screen.getByRole("combobox");
    await userEvent.type(input, "nothing");
    expect(screen.queryByRole("option")).not.toBeInTheDocument();
    fireEvent.blur(input);
    expect(input).toHaveValue("");
    expect(onPick).not.toHaveBeenCalled();
  });

  it("closes on Escape and keeps the value", async () => {
    render(<Topics onPick={vi.fn()} />);
    const input = screen.getByRole("combobox");
    await userEvent.click(input);
    expect(screen.getAllByRole("option")).toHaveLength(3);
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("option")).not.toBeInTheDocument();
  });

  it("collects several values and removes the last with Backspace", async () => {
    const onChange = vi.fn();
    render(
      <Autocomplete
        multiple
        options={TOPICS}
        value={["/LIDAR_TOP", "/CAM_BACK"]}
        onChange={(_event, value) => {
          onChange(value);
        }}
        renderInput={(params) => <TextField {...params} label="Topics" />}
      />,
    );
    await userEvent.click(screen.getByRole("combobox"));
    await userEvent.keyboard("{Backspace}");
    expect(onChange).toHaveBeenCalledExactlyOnceWith(["/LIDAR_TOP"]);
  });

  it("accepts any text with freeSolo", async () => {
    const onChange = vi.fn();
    render(
      <Autocomplete
        freeSolo
        options={TOPICS}
        onChange={(_event, value) => {
          onChange(value);
        }}
        renderInput={(params) => <TextField {...params} label="Topic" />}
      />,
    );
    await userEvent.type(screen.getByRole("combobox"), "/new{Enter}");
    expect(onChange).toHaveBeenCalledExactlyOnceWith("/new");
  });
});
