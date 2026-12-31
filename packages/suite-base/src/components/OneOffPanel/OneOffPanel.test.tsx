/** @vitest-environment jsdom */
// SPDX-License-Identifier: MPL-2.0

import { fireEvent, render, screen } from "@testing-library/react";

import { usePanelCatalog } from "@digitalis/suite-base/context/PanelCatalogContext";
import PanelSetup from "@digitalis/suite-base/test/PanelSetup";
import { PANEL_TITLE_CONFIG_KEY } from "@digitalis/suite-base/util/layout";

import { OneOffPanel } from "./OneOffPanel";
import { useOneOffPanels } from "./oneOffPanels";

beforeAll(() => {
  // jsdom lacks it; useAddPanel measures the panels on screen to place a pinned one
  Element.prototype.checkVisibility = () => true;
});

function Peek({ onClose }: { onClose: () => void }) {
  const info = usePanelCatalog().getPanelByType("CallService");
  return (
    info && (
      <OneOffPanel
        info={info}
        configKey="CallService!peek"
        width={480}
        peekTopic="/a"
        onClose={onClose}
      />
    )
  );
}

it("pins a peeked panel without its topic title, and leaves the quick panel's config alone", async () => {
  const quickPanelConfig = { serviceName: "/quick" };
  useOneOffPanels.setState({
    configs: {
      CallService: quickPanelConfig,
      "CallService!peek": { [PANEL_TITLE_CONFIG_KEY]: "Topic title", serviceName: "/peek" },
    },
  });
  const actions: unknown[] = [];
  const onClose = vi.fn();
  render(
    <PanelSetup
      onLayoutAction={(action) => {
        actions.push(action);
      }}
    >
      <Peek onClose={onClose} />
    </PanelSetup>,
  );
  expect(await screen.findByText("Topic title")).toBeTruthy();
  expect(screen.queryByTitle("Panel settings")).toBeNull();

  fireEvent.click(screen.getByTitle("Pin to layout"));

  expect(onClose).toHaveBeenCalledTimes(1);
  const pinned = JSON.stringify(actions);
  expect(pinned).toContain("/peek");
  expect(pinned).not.toContain("Topic title");
  expect(useOneOffPanels.getState().configs["CallService"]).toBe(quickPanelConfig);
});
