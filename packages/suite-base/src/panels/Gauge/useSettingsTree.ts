// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { TFunction } from "i18next";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";

import type { ColorScaleOption } from "@digitalis/suite-base/components/SettingsTreeEditor/types";
import { DATA_TYPES } from "@digitalis/suite-base/panels/Gauge/constants";
import type { DocumentedNode } from "@digitalis/suite-base/panels/shared/documentedSettings";

import { getColorStops } from "./buildConicGradient";
import { validAngles, validLimits } from "./limits";
import { ColorMapConfig, ColorModeConfig, SettingsTreeNodesProps } from "./types";

/** Shows the controls for the selected display and reports invalid inclinometer thresholds. */
export function buildSettingsTree(
  { config, error }: SettingsTreeNodesProps,
  t: TFunction<"gauge">,
): Record<"general", DocumentedNode> {
  const {
    colorMap,
    colorMode,
    gradient,
    maxValue,
    minValue,
    path,
    reverse,
    style,
    angleUnit,
    angleRange,
    warningAngle,
    criticalAngle,
  } = config;
  const colorMapOption = (label: string, map: ColorMapConfig): ColorScaleOption<string> => ({
    label,
    value: map,
    // As the gauge draws them, so also reversed
    colors: getColorStops({ ...config, colorMode: ColorModeConfig.COLORMAP, colorMap: map }).map(
      ({ color }) => color,
    ),
  });
  const isAngle = style === "roll" || style === "pitch";
  return {
    general: {
      error,
      fields: {
        style: {
          label: t("style"),
          help: t("styleHelp"),
          input: "select",
          value: style,
          options: (["dial", "bar", "roll", "pitch"] as const).map((mode) => ({
            label: t(mode),
            value: mode,
          })),
        },
        path: {
          label: t("messagePath.label"),
          help: t("messagePath.help"),
          input: "messagepath",
          supportsMathModifiers: true,
          value: path,
          validTypes: DATA_TYPES,
        },
        ...(isAngle && {
          angleUnit: {
            label: t("angleUnit"),
            help: t("angleUnitHelp"),
            input: "select",
            value: angleUnit,
            options: [
              { label: t("degrees"), value: "degrees" },
              { label: t("radians"), value: "radians" },
            ],
          },
          angleRange: {
            label: t("angleRange"),
            help: t("angleRangeHelp"),
            input: "number",
            value: angleRange,
            error: validAngles(config) ? undefined : t("invalidAngles"),
          },
          warningAngle: {
            label: t("warningAngle"),
            help: t("warningAngleHelp"),
            input: "number",
            value: warningAngle,
          },
          criticalAngle: {
            label: t("criticalAngle"),
            help: t("criticalAngleHelp"),
            input: "number",
            value: criticalAngle,
          },
        }),
        ...(!isAngle && {
          minValue: {
            label: t("minValue.label"),
            help: t("minValue.help"),
            input: "number",
            value: minValue,
          },
          maxValue: {
            label: t("maxValue.label"),
            help: t("maxValue.help"),
            input: "number",
            value: maxValue,
            error: validLimits(config) ? undefined : t("invalidLimits"),
          },
          colorMode: {
            label: t("colorMode.label"),
            help: t("colorMode.help"),
            input: "select",
            value: colorMode,
            options: [
              { label: t("colorMode.options.colorMap"), value: ColorModeConfig.COLORMAP },
              { label: "Gradient", value: ColorModeConfig.GRADIENT },
            ],
          },
          ...(colorMode === ColorModeConfig.COLORMAP && {
            colorMap: {
              label: t("colorMode.options.colorMap"),
              help: t("colorMap.help"),
              input: "select",
              value: colorMap,
              options: [
                colorMapOption(
                  t("colorMap.options.redYellowGreen"),
                  ColorMapConfig.RED_YELLOW_GREEN,
                ),
                colorMapOption(t("colorMap.options.rainbow"), ColorMapConfig.RAINBOW),
                colorMapOption(t("colorMap.options.turbo"), ColorMapConfig.TURBO),
              ],
            },
          }),
          ...(colorMode === ColorModeConfig.GRADIENT && {
            gradient: {
              label: t("colorMode.options.gradient"),
              help: t("gradientHelp"),
              input: ColorModeConfig.GRADIENT,
              value: gradient,
            },
          }),
          reverse: {
            label: t("reverse.label"),
            help: t("reverse.help"),
            input: "boolean",
            value: reverse,
          },
        }),
      },
    },
  };
}

export function useSettingsTree({
  config,
  error,
}: SettingsTreeNodesProps): Record<"general", DocumentedNode> {
  const { t } = useTranslation("gauge");
  return useMemo(() => buildSettingsTree({ config, error }, t), [config, error, t]);
}
