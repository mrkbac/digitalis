// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { useEffect } from "react";
import { StoryObj } from "storybook-react-rsbuild";

import { Toasts } from "./Toasts";
import { showToast } from "./toast";

export default {
  title: "components/Toasts",
  component: Toasts,
  parameters: {
    chromatic: {
      delay: 100,
    },
    colorScheme: "dark",
  },
};

export const OneError: StoryObj = {
  render: function Story() {
    useEffect(() => {
      showToast("Something bad happened", { variant: "error", persist: true });
    }, []);

    return <Toasts />;
  },
};

export const OneWarning: StoryObj = {
  render: function Story() {
    useEffect(() => {
      showToast("This is the final countdown", { variant: "warning", persist: true });
    }, []);

    return <Toasts />;
  },
};

export const OneInfo: StoryObj = {
  render: function Story() {
    useEffect(() => {
      showToast("This is the final countdown", { variant: "info", persist: true });
    }, []);

    return <Toasts />;
  },
};

export const MultipleMessages: StoryObj = {
  render: function Story() {
    useEffect(() => {
      showToast("Something bad happened 1", { variant: "error", persist: true });
      showToast("Here's a helpful tip", { variant: "default", persist: true });
      showToast("Just a warning", { variant: "warning", persist: true });
      showToast("Great job!", { variant: "success", persist: true });
      showToast("Something happened 2", { variant: "info", persist: true });
    }, []);

    return <Toasts />;
  },
};

export const MultipleMessagesLightTheme: StoryObj = {
  ...MultipleMessages,
  parameters: { colorScheme: "light" },
};
