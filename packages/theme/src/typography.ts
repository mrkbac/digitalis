// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { TypographyVariantsOptions, TypographyStyle } from "@mui/material/styles";

import { fontSize, fontWeight } from "./tokens";

interface CustomTypographyOptions {
  fontMonospace: string;
  fontSansSerif: string;
  fontFeatureSettings: string;
}

// We explicitly avoid fallback fonts (such as 'monospace') here to work around a bug in
// Chrome/Chromium on Windows that causes crashes when multiple Workers try to access fonts that
// have not yet been loaded. There is a race against the internal DirectWrite font cache which
// ends up crashing in DWriteFontFamily::GetFirstMatchingFont() or DWriteFont::Create().
//
// https://bugs.chromium.org/p/chromium/issues/detail?id=1261577
export const fontSansSerif = "'Inter'";
export const fontMonospace = "'IBM Plex Mono'";

export const fontFeatureSettings = [
  "'tnum'", // enable tabular-numerals
  "'calt' 0", // disable contextual-alternates
].join(",");

const text = (
  size: keyof typeof fontSize,
  lineHeight: number,
  weight: keyof typeof fontWeight = "regular",
): TypographyStyle => ({
  fontFeatureSettings,
  fontSize: fontSize[size],
  lineHeight: `${lineHeight}px`,
  fontWeight: fontWeight[weight],
  letterSpacing: 0,
});

const title: TypographyStyle = { ...text("title", 24, "strong"), letterSpacing: "-0.01em" };

export const customTypography: CustomTypographyOptions = {
  fontSansSerif,
  fontMonospace,
  fontFeatureSettings,
};

export const typography: TypographyVariantsOptions = {
  fontFamily: fontSansSerif,
  fontSize: 12,
  fontWeightRegular: fontWeight.regular,
  fontWeightMedium: fontWeight.medium,
  fontWeightBold: fontWeight.strong,
  body1: text("reading", 20),
  body2: text("base", 16),
  caption: text("small", 16),
  button: { ...text("base", 16, "medium"), textTransform: "none" },
  // Section labels: quiet, in sentence case
  overline: { ...text("small", 16, "medium"), textTransform: "none" },
  subtitle1: text("reading", 20, "medium"),
  subtitle2: text("base", 16, "medium"),
  h1: { ...text("display", 32, "strong"), letterSpacing: "-0.02em" },
  h2: { ...text("display", 32, "strong"), letterSpacing: "-0.02em" },
  h3: title,
  h4: title,
  h5: text("reading", 20, "strong"),
  h6: text("reading", 20, "strong"),
};
