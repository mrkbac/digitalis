/** @jest-environment jsdom */

// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";

import { IAppTimeFormat } from "@digitalis/suite-base/hooks/useAppTimeFormat";
import ThemeProvider from "@digitalis/suite-base/theme/ThemeProvider";
import clipboard from "@digitalis/suite-base/util/clipboard";

import {
  UnconnectedPlaybackTimeDisplay,
  formatElapsed,
  formatIsoUtc,
} from "./UnconnectedPlaybackTimeDisplay";

const copyButtonRenders = vi.hoisted(() => ({ count: 0 }));
vi.mock("@digitalis/suite-base/components/CopyButton", async (importOriginal) => {
  const { default: CopyButton } =
    await importOriginal<typeof import("@digitalis/suite-base/components/CopyButton")>();
  return {
    default: (props: Parameters<typeof CopyButton>[0]) => {
      copyButtonRenders.count++;
      return <CopyButton {...props} />;
    },
  };
});

const textFieldRenders = vi.hoisted(() => ({ count: 0 }));
vi.mock("@mui/material", async (importOriginal) => {
  const material = await importOriginal<typeof import("@mui/material")>();
  return {
    ...material,
    TextField: (props: Parameters<typeof material.TextField>[0]) => {
      textFieldRenders.count++;
      return <material.TextField {...props} />;
    },
  };
});

const appTimeFormat: IAppTimeFormat = {
  formatDate: () => "",
  formatTime: () => "",
  timeFormat: "SEC",
  setTimeFormat: async () => {},
  timeZone: undefined,
};

describe("UnconnectedPlaybackTimeDisplay", () => {
  it("sizes the input to the displayed text, including while editing", () => {
    render(
      <ThemeProvider isDark={false}>
        <UnconnectedPlaybackTimeDisplay
          appTimeFormat={appTimeFormat}
          currentTime={{ sec: 1, nsec: 0 }}
          onSeek={() => {}}
          onPause={() => {}}
          isPlaying={false}
        />
      </ThemeProvider>,
    );
    const input = screen.getByRole<HTMLInputElement>("textbox");
    expect(input.size).toBe(input.value.length);

    fireEvent.focus(input);
    const edited = "2025-06-12 10:50:40.599 AM Europe/Berlin";
    fireEvent.change(input, { target: { value: edited } });
    expect(input.size).toBe(edited.length);
  });
});

describe("on a phone", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each([
    ["UTC", "12:00:01.000 AM"],
    ["Europe/Berlin", "1:00:01.000 AM"],
  ])("shows the clock time without its zone (%s)", (timezone, expected) => {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: true,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    render(
      <ThemeProvider isDark={false}>
        <UnconnectedPlaybackTimeDisplay
          appTimeFormat={{ ...appTimeFormat, timeFormat: "TOD" }}
          timezone={timezone}
          currentTime={{ sec: 1, nsec: 0 }}
          onSeek={() => {}}
          onPause={() => {}}
          isPlaying={false}
        />
      </ThemeProvider>,
    );
    expect(screen.getByRole<HTMLInputElement>("textbox").value).toBe(expected);
  });
});

describe("formatIsoUtc", () => {
  it("keeps nanosecond precision", () => {
    expect(formatIsoUtc({ sec: 1_749_718_240, nsec: 599_000_001 })).toBe(
      "2025-06-12T08:50:40.599000001Z",
    );
  });
});

describe("formatElapsed", () => {
  it("keeps nanoseconds", () => {
    expect(formatElapsed({ sec: 0, nsec: 5 })).toBe("0:00:00.000000005");
    expect(formatElapsed({ sec: 3723, nsec: 400_000_000 })).toBe("1:02:03.400000000");
  });
});

describe("blur", () => {
  it("does not seek when the time was not edited", () => {
    const onSeek = vi.fn();
    const ui = (currentTime: { sec: number; nsec: number }) => (
      <ThemeProvider isDark={false}>
        <UnconnectedPlaybackTimeDisplay
          appTimeFormat={appTimeFormat}
          startTime={{ sec: 1, nsec: 0 }}
          currentTime={currentTime}
          endTime={{ sec: 3, nsec: 0 }}
          onSeek={onSeek}
          onPause={() => {}}
          isPlaying={false}
        />
      </ThemeProvider>
    );
    const { rerender } = render(ui({ sec: 2, nsec: 5 }));
    const input = screen.getByRole<HTMLInputElement>("textbox");
    fireEvent.focus(input);
    fireEvent.blur(input);
    expect(onSeek).not.toHaveBeenCalled();

    // The time moving while focused must not make blur seek back to the focus-time text
    fireEvent.focus(input);
    rerender(ui({ sec: 2, nsec: 700_000_000 }));
    fireEvent.blur(input);
    expect(onSeek).not.toHaveBeenCalled();

    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "2.5" } });
    fireEvent.blur(input);
    expect(onSeek).toHaveBeenCalledWith({ sec: 2, nsec: 500_000_000 });

    vi.useFakeTimers();
    try {
      fireEvent.focus(input);
      fireEvent.change(input, { target: { value: "invalid" } });
      fireEvent.blur(input);
      expect(input.getAttribute("aria-invalid")).toBe("true");
      act(() => {
        vi.advanceTimersByTime(600);
      });
      expect(input.getAttribute("aria-invalid")).toBe("false");
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("time format menu", () => {
  function renderOpenMenu(setTimeFormat = vi.fn(async () => {})) {
    render(
      <ThemeProvider isDark={false}>
        <UnconnectedPlaybackTimeDisplay
          appTimeFormat={{ ...appTimeFormat, setTimeFormat }}
          startTime={{ sec: 1, nsec: 0 }}
          currentTime={{ sec: 2, nsec: 5 }}
          endTime={{ sec: 3, nsec: 0 }}
          onSeek={() => {}}
          onPause={() => {}}
          isPlaying={false}
        />
      </ThemeProvider>,
    );
    fireEvent.click(screen.getByTestId("playback-time-display-toggle-button"));
    return setTimeFormat;
  }

  it("lists copy-only formats with a copy button each", () => {
    renderOpenMenu();
    expect(screen.getByLabelText("Copy current time")).toBeTruthy();
    expect(screen.getByText("2000000005")).toBeTruthy();
    expect(screen.getByText("0:00:01.000000005")).toBeTruthy();
    expect(screen.getByLabelText("Copy Nanoseconds")).toBeTruthy();
  });

  it("copies a row without selecting it or closing the menu", async () => {
    const copy = vi.spyOn(clipboard, "copy").mockResolvedValue();
    const setTimeFormat = renderOpenMenu();

    await act(async () => {
      fireEvent.click(screen.getByLabelText("Copy Seconds"));
    });
    expect(copy).toHaveBeenLastCalledWith("2.000000005");

    // Copy-only rows copy on activation, which keyboard users reach with Enter.
    await act(async () => {
      fireEvent.click(screen.getByTestId("playback-time-display-option-NS"));
    });
    expect(copy).toHaveBeenLastCalledWith("2000000005");
    expect(screen.getByText("Copied")).toBeTruthy();

    // Ctrl/Cmd+C copies the focused row, including the selectable ones.
    await act(async () => {
      fireEvent.keyDown(screen.getByTestId("playback-time-display-option-SEC"), {
        key: "c",
        ctrlKey: true,
      });
    });
    expect(copy).toHaveBeenLastCalledWith("2.000000005");

    expect(setTimeFormat).not.toHaveBeenCalled();
    expect(screen.getByRole("menu")).toBeTruthy();
  });
});

describe("playback ticks", () => {
  function display(nsec: number) {
    return (
      <ThemeProvider isDark={false}>
        <UnconnectedPlaybackTimeDisplay
          appTimeFormat={appTimeFormat}
          startTime={START_TIME}
          currentTime={{ sec: 2, nsec }}
          endTime={END_TIME}
          onSeek={onSeek}
          onPause={onPause}
          isPlaying
        />
      </ThemeProvider>
    );
  }
  // Stable between ticks, as the app passes them
  const START_TIME = { sec: 1, nsec: 0 };
  const END_TIME = { sec: 3, nsec: 0 };
  const onSeek = () => {};
  const onPause = () => {};

  it("shows the new time without rendering the copy button and the closed menu again", async () => {
    const copy = vi.spyOn(clipboard, "copy").mockResolvedValue();
    const { rerender } = render(display(5));
    const rendersBefore = copyButtonRenders.count;

    rerender(display(6));
    expect(screen.getByRole<HTMLInputElement>("textbox").value).toBe("2.000000006");
    expect(copyButtonRenders.count).toBe(rendersBefore);
    expect(screen.queryByRole("menu")).toBeNull();

    // The copy button still copies the time shown now
    await act(async () => {
      fireEvent.click(screen.getByLabelText("Copy current time"));
    });
    expect(copy).toHaveBeenLastCalledWith("2.000000006");
  });

  it("shows the new time and its width without rendering the text field again", () => {
    const { rerender } = render(display(5));
    const input = screen.getByRole<HTMLInputElement>("textbox");
    const rendersBefore = textFieldRenders.count;

    rerender(display(6));
    expect(input.value).toBe("2.000000006");
    rerender(
      <ThemeProvider isDark={false}>
        <UnconnectedPlaybackTimeDisplay
          appTimeFormat={appTimeFormat}
          startTime={START_TIME}
          currentTime={{ sec: 12, nsec: 7 }}
          endTime={END_TIME}
          onSeek={onSeek}
          onPause={onPause}
          isPlaying
        />
      </ThemeProvider>,
    );

    expect(input.value).toBe("12.000000007");
    expect(input.getAttribute("value")).toBe("12.000000007");
    expect(input.size).toBe("12.000000007".length);
    expect(textFieldRenders.count).toBe(rendersBefore);
  });

  it("starts an edit from the newest time and shows the time again after it", () => {
    const { rerender } = render(display(5));
    const input = screen.getByRole<HTMLInputElement>("textbox");
    rerender(display(6));

    fireEvent.focus(input);
    expect(input.value).toBe("2.000000006");
    fireEvent.change(input, { target: { value: "2.5" } });
    rerender(display(7));
    expect(input.value).toBe("2.5");

    fireEvent.blur(input);
    rerender(display(8));
    expect(input.value).toBe("2.000000008");
  });

  it("keeps the open menu's values at the current time", () => {
    const { rerender } = render(display(5));
    fireEvent.click(screen.getByTestId("playback-time-display-toggle-button"));
    expect(screen.getByText("2000000005")).toBeTruthy();

    rerender(display(6));
    expect(screen.getByText("2000000006")).toBeTruthy();
    expect(screen.getByText("0:00:01.000000006")).toBeTruthy();
  });

  it("shows the current values when the menu is opened again", async () => {
    const { rerender } = render(display(5));
    fireEvent.click(screen.getByTestId("playback-time-display-toggle-button"));
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
    await waitFor(() => {
      expect(screen.queryByRole("menu")).toBeNull();
    });

    rerender(display(7));
    fireEvent.click(screen.getByTestId("playback-time-display-toggle-button"));
    expect(screen.getByText("2000000007")).toBeTruthy();
  });
});
