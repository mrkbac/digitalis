// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { IconButtonProps, IconButton as MuiIconButton, Stack } from "@mui/material";
import { Meta, StoryObj } from "storybook-react-rsbuild";

import { AlarmIcon, DeleteIcon, FingerprintIcon, MarketplaceIcon } from "../icons";

const colors: IconButtonProps["color"][] = [
  "inherit",
  "primary",
  "secondary",
  "success",
  "error",
  "info",
  "warning",
];

export default {
  component: MuiIconButton,
  title: "Theme/Inputs/Icon Button",
  args: {},
} as Meta<typeof MuiIconButton>;

export const Default: StoryObj = {
  render: () => (
    <Stack
      direction="row"
      sx={{
        justifyContent: "center",
        alignItems: "center",
        padding: 2,
      }}
    >
      <MuiIconButton aria-label="delete">
        <DeleteIcon fontSize="small" />
      </MuiIconButton>
      <MuiIconButton aria-label="delete" disabled color="primary">
        <DeleteIcon fontSize="small" />
      </MuiIconButton>
      <MuiIconButton color="secondary" aria-label="add an alarm">
        <AlarmIcon fontSize="small" />
      </MuiIconButton>
      <MuiIconButton color="primary" aria-label="add to shopping cart">
        <MarketplaceIcon fontSize="small" />
      </MuiIconButton>
    </Stack>
  ),
};

export const Sizes: StoryObj = {
  render: () => (
    <Stack
      direction="row"
      sx={{
        justifyContent: "center",
        alignItems: "center",
        padding: 2,
      }}
    >
      <MuiIconButton aria-label="delete" size="small">
        <DeleteIcon style={{ fontSize: 12 }} />
      </MuiIconButton>
      <MuiIconButton aria-label="delete" size="small">
        <DeleteIcon style={{ fontSize: 16 }} />
      </MuiIconButton>
      <MuiIconButton aria-label="delete" size="large">
        <DeleteIcon fontSize="small" />
      </MuiIconButton>
      <MuiIconButton aria-label="delete" size="large">
        <DeleteIcon style={{ fontSize: 28 }} />
      </MuiIconButton>
    </Stack>
  ),
};

export const Color: StoryObj = {
  render: () => (
    <Stack
      direction="row"
      sx={{
        justifyContent: "center",
        alignItems: "center",
        padding: 2,
      }}
    >
      {colors.map((color) => (
        <MuiIconButton {...{ color }} key={color}>
          <FingerprintIcon fontSize="small" />
        </MuiIconButton>
      ))}
    </Stack>
  ),
};
