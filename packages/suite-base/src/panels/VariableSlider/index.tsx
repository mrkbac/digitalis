// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/
//
// This file incorporates work covered by the following copyright and
// permission notice:
//
//   Copyright 2019-2021 Cruise LLC
//
//   This source code is licensed under the Apache License, Version 2.0,
//   found at http://www.apache.org/licenses/LICENSE-2.0
//   You may not use this file except in compliance with the License.

import { produce } from "immer";
import * as _ from "lodash-es";
import { useCallback, useEffect, useState } from "react";
import { useThrottledCallback } from "use-debounce";

import { SettingsTreeAction } from "@digitalis/suite";
import Panel from "@digitalis/suite-base/components/Panel";
import PanelToolbar from "@digitalis/suite-base/components/PanelToolbar";
import Stack from "@digitalis/suite-base/components/Stack";
import useGlobalVariables from "@digitalis/suite-base/hooks/useGlobalVariables";
import {
  STEADY_DIGITS,
  SteadyText,
  steadyReading,
} from "@digitalis/suite-base/panels/shared/steadyReading";
import { usePanelSettingsTreeUpdate } from "@digitalis/suite-base/providers/PanelStateContextProvider";
import { SaveConfig } from "@digitalis/suite-base/types/panels";
import { Slider, Typography } from "@digitalis/suite-base/ui";
import { useTheme } from "@digitalis/theme";

import { buildSettingsTree, defaultConfig } from "./settings";
import { VariableSliderConfig } from "./types";

function useVariableSliderSettings(
  config: VariableSliderConfig,
  saveConfig: SaveConfig<VariableSliderConfig>,
): void {
  const updatePanelSettingsTree = usePanelSettingsTreeUpdate();

  const actionHandler = useCallback(
    (action: SettingsTreeAction) => {
      if (action.action !== "update") {
        return;
      }

      saveConfig(
        produce<VariableSliderConfig>((draft) => {
          const path = action.payload.path.slice(1);
          if (["min", "max"].includes(path[0] ?? "")) {
            _.set(draft, ["sliderProps", ...path], action.payload.value);
          } else if (path[0] === "step" && action.payload.input === "number") {
            draft.sliderProps.step = action.payload.value;
          } else {
            _.set(draft, path, action.payload.value);
          }
        }),
      );
    },
    [saveConfig],
  );

  useEffect(() => {
    updatePanelSettingsTree({
      actionHandler,
      nodes: buildSettingsTree(config),
    });
  }, [actionHandler, config, updatePanelSettingsTree]);
}

type Props = {
  config: VariableSliderConfig;
  saveConfig: SaveConfig<VariableSliderConfig>;
};

const formatLimit = (value: number) =>
  value.toLocaleString(undefined, { maximumFractionDigits: 6 });
const countDecimals = (value: number) => Math.min(6, String(value).split(".")[1]?.length ?? 0);

function VariableSliderPanel(props: Props): React.JSX.Element {
  const { config, saveConfig } = props;
  const { sliderProps, globalVariableName } = config;
  const { globalVariables, setGlobalVariables } = useGlobalVariables();
  const { min = 0, max = 10, step = 1 } = sliderProps;
  const globalVariableValue = globalVariables[globalVariableName];
  const theme = useTheme();
  const externalValue = typeof globalVariableValue === "number" ? globalVariableValue : 0;
  const [sliderValue, setSliderValue] = useState<number | number[]>(externalValue);
  // Follow changes made elsewhere (another panel, a renamed variable)
  const [syncedValue, setSyncedValue] = useState(externalValue);
  if (syncedValue !== externalValue) {
    setSyncedValue(externalValue);
    setSliderValue(externalValue);
  }

  useVariableSliderSettings(config, saveConfig);

  const updateVariable = useCallback(
    (value: number | number[]) => {
      if (value !== globalVariableValue) {
        setGlobalVariables({ [globalVariableName]: value });
      }
    },
    [globalVariableName, globalVariableValue, setGlobalVariables],
  );
  // While it moves, so that settings and paths with the variable follow
  const updateVariableThrottled = useThrottledCallback(updateVariable, 100);
  const sliderOnChange = useCallback(
    (_event: Event, value: number) => {
      setSliderValue(value);
      updateVariableThrottled(value);
    },
    [setSliderValue, updateVariableThrottled],
  );

  const shownValue = sliderValue as number;
  // As many decimals as any step of the slider needs, or a value set elsewhere
  const decimals = Math.max(...[min, max, step, shownValue].map(countDecimals));

  // A value set elsewhere can be finer than what is worth keeping room for
  const isRounded = Number(shownValue.toFixed(decimals)) !== shownValue;

  const marks = [
    { value: min, label: formatLimit(min) },
    { value: max, label: formatLimit(max) },
  ];

  return (
    <Stack fullHeight>
      <PanelToolbar />
      <Stack
        flex="auto"
        alignItems="center"
        justifyContent="center"
        fullHeight
        gap={2}
        paddingY={2}
        paddingX={3}
      >
        <Slider
          aria-label={globalVariableName}
          min={min}
          max={max}
          step={step}
          marks={marks}
          value={shownValue}
          onChange={sliderOnChange}
          onChangeCommitted={() => {
            updateVariableThrottled.flush(); // Not later, when an undo may have come first
          }}
        />
        <Typography variant="h5" style={{ ...STEADY_DIGITS, marginTop: theme.spacing(-2) }}>
          {isRounded ? (
            String(shownValue)
          ) : (
            <SteadyText as="span" reading={steadyReading(shownValue, { min, max, decimals })} />
          )}
        </Typography>
      </Stack>
    </Stack>
  );
}

export default Panel(
  Object.assign(VariableSliderPanel, {
    panelType: "GlobalVariableSliderPanel",
    defaultConfig,
  }),
);
