/** @jest-environment jsdom */

// SPDX-License-Identifier: MPL-2.0

import { render } from "@testing-library/react";
import { useTranslation } from "react-i18next";

import { PanelButton, PanelIconButton } from "@digitalis/suite-base/components/PanelButton";
import { AddIcon } from "@digitalis/theme/src/icons";

import type { Command } from "./commands";
import { panelButtonCommands } from "./panelButtonCommands";

const zoomIn: PanelButton = { id: "mapZoomIn", icon: AddIcon, placement: "overlay" };
const zoomOut: PanelButton = { id: "mapZoomOut", icon: AddIcon, placement: "overlay" };
const inline: PanelButton = { id: "mapCompass", icon: AddIcon, placement: "inline" };

describe("panelButtonCommands", () => {
  let commands: Command[];

  function Commands() {
    const { t } = useTranslation("panelButtons");
    commands = panelButtonCommands("Map!a", [zoomIn, zoomOut, inline], t, vi.fn());
    return undefined;
  }

  it("presses the enabled toolbar and overlay buttons the panel shows", () => {
    const press = vi.fn();
    const pressInner = vi.fn();
    render(
      <div data-panel-id="Map!a">
        <div data-panel-id="Map!inner">
          <PanelIconButton button={zoomIn} onClick={pressInner} />
        </div>
        <PanelIconButton button={zoomIn} onClick={press} />
        <PanelIconButton button={zoomOut} disabled />
        <PanelIconButton button={inline} />
      </div>,
    );
    render(<Commands />);

    expect(commands.map(({ id, title }) => [id, title])).toEqual([
      ["panel.button.mapZoomIn", "Zoom in"],
    ]);
    commands[0]!.run!();
    expect(press).toHaveBeenCalledOnce();
    expect(pressInner).not.toHaveBeenCalled();
  });
});
