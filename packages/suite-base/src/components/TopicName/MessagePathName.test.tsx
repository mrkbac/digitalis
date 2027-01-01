/** @jest-environment jsdom */
// SPDX-License-Identifier: MPL-2.0

import { render } from "@testing-library/react";

import ThemeProvider from "@digitalis/suite-base/theme/ThemeProvider";

import { MessagePathName } from "./MessagePathName";
import { TopicName } from "./TopicName";

function renderPath(props: React.ComponentProps<typeof MessagePathName>) {
  return render(
    <ThemeProvider isDark={false}>
      <MessagePathName {...props} />
    </ThemeProvider>,
  );
}

const coloredSegments = (container: HTMLElement) =>
  [...container.querySelectorAll<HTMLElement>("span[style]")].map((el) => el.textContent);
const marked = (container: HTMLElement) =>
  [...container.querySelectorAll("mark")].map((el) => el.textContent);

describe("MessagePathName", () => {
  it("colors the topic and leaves the fields plain", () => {
    // Given / When
    const { container } = renderPath({ path: "/camera/front/image_raw.header.stamp" });

    // Then
    expect(container.textContent).toBe("/camera/front/image_raw.header.stamp");
    expect(coloredSegments(container)).toEqual(["camera", "front", "image_raw"]);
  });

  it("colors a quoted topic inside its quotes", () => {
    // Given / When
    const { container } = renderPath({ path: '"/camera/front left".data' });

    // Then
    expect(container.textContent).toBe('"/camera/front left".data');
    expect(coloredSegments(container)).toEqual(["camera", "front left"]);
  });

  it("colors a topic inside backticks", () => {
    const { container } = renderPath({ path: "`/camera/front left`.data" });
    expect(container.textContent).toBe("`/camera/front left`.data");
    expect(coloredSegments(container)).toEqual(["camera", "front left"]);
  });

  it("colors an escaped quoted topic like the topic itself", () => {
    // Given: the topic /a"b/c, spelled "/a\"b/c" in a message path
    const colors = (container: HTMLElement) =>
      [...container.querySelectorAll<HTMLElement>("span[style]")].map((el) => el.style.color);
    const sidebar = render(
      <ThemeProvider isDark={false}>
        <TopicName name='/a"b/c' />
      </ThemeProvider>,
    ).container;

    // When
    const { container } = renderPath({ path: '"/a\\"b/c".x' });

    // Then
    expect(container.textContent).toBe('"/a\\"b/c".x');
    expect(colors(container)).toEqual(colors(sidebar));
  });

  it("shows text that isn't a message path as it is", () => {
    // Given / When
    const { container } = renderPath({ path: "/camera/front{" });

    // Then
    expect(container.textContent).toBe("/camera/front{");
    expect(coloredSegments(container)).toEqual([]);
  });

  it("marks matches in the topic, the quotes and the fields", () => {
    // Given: '"/a b".x' with matches on the opening quote, "a", the closing quote and "x"
    const indices = new Set([0, 2, 5, 7]);

    // When
    const { container } = renderPath({ path: '"/a b".x', indices });

    // Then
    expect(marked(container)).toEqual(['"', "a", '"', "x"]);
  });
});
