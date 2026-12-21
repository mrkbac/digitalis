/** @jest-environment jsdom */
// SPDX-License-Identifier: MPL-2.0

import { render } from "@testing-library/react";

import ThemeProvider from "@digitalis/suite-base/theme/ThemeProvider";

import { TextWithTopics } from "./TextWithTopics";

describe("TextWithTopics", () => {
  it("colors words that start with a slash and keeps the rest of the text", () => {
    // Given / When
    const { container } = render(
      <ThemeProvider isDark>
        <TextWithTopics text="Publish  /cmd_vel now" />
      </ThemeProvider>,
    );

    // Then
    expect(container.textContent).toBe("Publish  /cmd_vel now");
    expect(
      [...container.querySelectorAll<HTMLElement>("span[style]")].map((el) => el.textContent),
    ).toEqual(["cmd_vel"]);
  });

  it("keeps a known topic whole instead of reading it as a path with a field", () => {
    // Given / When
    const { container } = render(
      <ThemeProvider isDark>
        <TextWithTopics text="/camera.front" topicNames={new Set(["/camera.front"])} />
      </ThemeProvider>,
    );

    // Then
    expect(
      [...container.querySelectorAll<HTMLElement>("span[style]")].map((el) => el.textContent),
    ).toEqual(["camera.front"]);
  });
});
