// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { Meta, StoryObj } from "storybook-react-rsbuild";

import { MemoryUseIndicator } from "@digitalis/suite-base/components/MemoryUseIndicator";
import MockMessagePipelineProvider from "@digitalis/suite-base/components/MessagePipeline/MockMessagePipelineProvider";

export default {
  title: "components/MemoryUseIndicator",
  component: MemoryUseIndicator,
  parameters: { colorScheme: "dark" },
  decorators: [
    (WrappedStory) => (
      <MockMessagePipelineProvider>
        <div style={{ padding: 20, display: "flex" }}>
          <WrappedStory />
        </div>
      </MockMessagePipelineProvider>
    ),
  ],
} satisfies Meta<typeof MemoryUseIndicator>;

export const Default: StoryObj = {};
