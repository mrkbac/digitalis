// SPDX-License-Identifier: MPL-2.0

import { addFilledDefaults } from "./filledDefaults";

const configs = (config: Record<string, unknown>) => ({ "Image!a": config });

describe("addFilledDefaults", () => {
  it("records values the panel changed, but none the user changed before", () => {
    const baseline = configs({ title: "saved", imageMode: {} });
    const mounted = configs({ title: "saved", imageMode: {}, topic: "", zoom: 1 });
    const filled = addFilledDefaults({}, { baseline, before: baseline, after: mounted });
    expect(filled).toEqual(configs({ topic: "", zoom: 1 }));

    // The user changes the title and zooms, then the panel changes everything itself
    const edited = configs({ title: "mine", imageMode: {}, topic: "", zoom: 2 });
    const picked = configs({ title: "other", imageMode: { a: 1 }, topic: "/image", zoom: 3 });
    expect(addFilledDefaults(filled, { baseline, before: edited, after: picked })).toEqual(
      configs({ imageMode: { a: 1 }, topic: "/image", zoom: 1 }),
    );
  });
});
