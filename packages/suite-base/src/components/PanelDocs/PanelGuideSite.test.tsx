/** @jest-environment jsdom */
// SPDX-License-Identifier: MPL-2.0

import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";

import { initI18n } from "@digitalis/suite-base/i18n";

import { PanelGuideSite, loadSiteEntries } from "./PanelGuideSite";

it("hydrates a page pre-rendered on another platform without errors", async () => {
  await initI18n();
  // Entries hold the key names, so each side loads its own, like the build and the browser do.
  const plot = async () => (await loadSiteEntries()).filter(({ info }) => info.title === "Plot");
  const userAgent = vi.spyOn(navigator, "userAgent", "get");

  userAgent.mockReturnValue("Linux");
  const serverEntries = await plot();
  const container = document.createElement("div");
  container.innerHTML = renderToString(<PanelGuideSite entries={serverEntries} slug="plot" />);
  const keys = () => [...container.querySelectorAll("kbd")].map((kbd) => kbd.textContent);
  expect(keys()).toContain("Alt+Scroll");

  userAgent.mockReturnValue("Mac");
  const entries = await plot();
  const errors: unknown[] = [];
  const root = hydrateRoot(container, <PanelGuideSite entries={entries} slug="plot" />, {
    onRecoverableError: (error) => errors.push(error),
  });
  await vi.waitFor(() => {
    expect(keys()).toContain("⌥Scroll");
  });
  root.unmount();
  expect(errors).toEqual([]);
  expect(keys()).not.toContain("Alt+Scroll");
});
