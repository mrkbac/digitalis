/** @jest-environment jsdom */
// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { render, screen } from "@testing-library/react";

import { CompatibilityBanner } from "./CompatibilityBanner";

const FIREFOX_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:152.0) Gecko/20100101 Firefox/152.0";

describe("CompatibilityBanner", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("stays hidden in a browser that isn't Chrome but has every API the app needs", () => {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue(FIREFOX_UA);
    expect("fromBase64" in Uint8Array).toBe(true);

    render(<CompatibilityBanner isDismissable />);

    // nothing at all: no banner, no spacer pushing the app down
    expect(document.body.textContent).toBe("");
    expect(document.body.querySelectorAll("div div")).toHaveLength(0);
  });

  it("shows when a required API is missing", () => {
    render(<CompatibilityBanner isDismissable supported={false} />);

    expect(screen.queryByText(/missing features/)).not.toBeNull();
  });

  it("always shows when the app can't start", () => {
    render(<CompatibilityBanner isDismissable={false} />);

    expect(screen.queryByText(/missing features/)).not.toBeNull();
  });
});
