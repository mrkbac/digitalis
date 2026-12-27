// SPDX-License-Identifier: MPL-2.0

import { LayoutData } from "@digitalis/suite-base/context/CurrentLayoutContext/actions";
import LayoutBuilder from "@digitalis/suite-base/testing/builders/LayoutBuilder";

import { addFilledDefaults } from "./filledDefaults";

const layout = (config: Record<string, unknown>): LayoutData =>
  LayoutBuilder.data({ configById: { "Image!a": config } });

describe("addFilledDefaults", () => {
  it("records missing values and ones it filled in before, but none the user set", () => {
    const loaded = layout({ title: "saved" });
    const mounted = layout({ title: "saved", topic: "", zoom: 1 });
    const filled = addFilledDefaults({}, loaded, mounted);
    expect(filled).toEqual({ "Image!a": { topic: "", zoom: 1 } });

    // The user zooms, then the panel picks a topic and changes the rest itself
    const zoomed = layout({ title: "saved", topic: "", zoom: 2 });
    const picked = layout({ title: "other", topic: "/image", zoom: 3 });
    expect(addFilledDefaults(filled, zoomed, picked)).toEqual({
      "Image!a": { topic: "/image", zoom: 1 },
    });
  });
});
