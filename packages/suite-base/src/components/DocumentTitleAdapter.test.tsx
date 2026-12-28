/** @jest-environment jsdom */
// SPDX-License-Identifier: MPL-2.0

import { render } from "@testing-library/react";

import MockMessagePipelineProvider from "@digitalis/suite-base/components/MessagePipeline/MockMessagePipelineProvider";

import DocumentTitleAdapter from "./DocumentTitleAdapter";

it("shows the open source, and the page's own title without one", () => {
  document.title = "Digitalis: open MCAP files";
  const ui = (name?: string) => (
    <MockMessagePipelineProvider name={name}>
      <DocumentTitleAdapter />
    </MockMessagePipelineProvider>
  );
  const { rerender } = render(ui());
  expect(document.title).toBe("Digitalis: open MCAP files");

  rerender(ui("drive.mcap"));
  expect(document.title).toContain("drive.mcap");

  rerender(ui());
  expect(document.title).toBe("Digitalis: open MCAP files");
});
