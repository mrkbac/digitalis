// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// Shared bits of the button panels (Publish, Call Service).

import type { DocumentedFields } from "@digitalis/suite-base/panels/shared/documentedSettings";
import type { Style } from "@digitalis/suite-base/ui/shared";
import { darken, getContrastText } from "@digitalis/theme";

/** Style of a button in a color picked by the user; undefined for the normal color. */
export function actionButtonStyle(buttonColor: string | undefined): Style | undefined {
  return buttonColor
    ? {
        "--button-color": buttonColor,
        "--button-text": getContrastText(buttonColor),
        "--button-hover": darken(buttonColor, 0.3),
      }
    : undefined;
}

export function formatTime(date: Date): string {
  return date.toLocaleTimeString(undefined, { hour12: false });
}

export function buttonSettingsFields(
  config: { buttonText?: string; buttonTooltip?: string; buttonColor?: string },
  textPlaceholder?: string,
): DocumentedFields {
  return {
    buttonText: {
      label: "Title",
      help: "Label of the button.",
      input: "string",
      value: config.buttonText,
      placeholder: textPlaceholder,
    },
    buttonTooltip: {
      label: "Tooltip",
      help: "Tooltip of the button; when empty, it shows the keyboard shortcut.",
      input: "string",
      value: config.buttonTooltip,
    },
    buttonColor: {
      label: "Color",
      help: "Background color of the button.",
      input: "rgb",
      value: config.buttonColor,
    },
  };
}
