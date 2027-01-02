// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import * as _ from "lodash-es";
import { memo, useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";

import { Immutable, RenderState, SettingsTreeAction } from "@digitalis/suite";
import { PanelIconButton } from "@digitalis/suite-base/components/PanelButton";
import Stack from "@digitalis/suite-base/components/Stack";
import { GlobalVariables } from "@digitalis/suite-base/hooks/useGlobalVariables";
import classes from "@digitalis/suite-base/panels/Indicator/Indicator.module.css";
import {
  DEFAULT_CONFIG,
  DEFAULT_FALLBACK_COLOR,
} from "@digitalis/suite-base/panels/Indicator/constants";
import {
  initialState,
  stateReducer,
} from "@digitalis/suite-base/panels/shared/gaugeAndIndicatorStateReducer";
import { useReplacePathDrop } from "@digitalis/suite-base/panels/shared/pathDrop";
import { usePathPanel } from "@digitalis/suite-base/panels/shared/usePathPanel";
import ThemeProvider from "@digitalis/suite-base/theme/ThemeProvider";
import { Typography } from "@digitalis/suite-base/ui";
import { showToast } from "@digitalis/suite-base/ui/toast";
import { configWithDefaults } from "@digitalis/suite-base/util/configWithDefaults";
import { randomUUID } from "@digitalis/suite-base/util/randomUUID";
import { getContrastText } from "@digitalis/theme";
import { MuteIcon } from "@digitalis/theme/src/icons";

import {
  AlertSnapshot,
  getAlerts,
  getNotificationPermission,
  playAlertSound,
  requestNotificationPermission,
  sendTestAlert,
  showAlertNotification,
} from "./alerts";
import { INDICATOR_BUTTONS } from "./buttons";
import { getMatchingRule } from "./getMatchingRule";
import { hasAlert, isAlerting } from "./isAlerting";
import { keepClip } from "./keepClip";
import { buildSettingsTree, settingsActionReducer } from "./settings";
import { IndicatorAlertSound, IndicatorProps, RawValueIndicator } from "./types";

function toRawValue(value: unknown): RawValueIndicator {
  return typeof value === "boolean" ||
    typeof value === "number" ||
    typeof value === "bigint" ||
    typeof value === "string"
    ? value
    : undefined;
}

export function Indicator({ context }: IndicatorProps): React.JSX.Element {
  const [config, setConfig] = useState(() =>
    configWithDefaults(DEFAULT_CONFIG, context.initialState),
  );

  const { style, rules, fallbackColor, fallbackLabel, alertsMuted = false } = config;
  const [seekCount, setSeekCount] = useState(0);

  const [state, dispatch] = useReducer(stateReducer, config, initialState);

  const { error, frame, latestMatchingQueriedData, parsedPath } = state;

  // Drop a field from the topic list to show it
  useReplacePathDrop(context, setConfig);

  // Global variables can fill in the path; seeks reset the alert baseline
  const onRender = useCallback((renderState: Immutable<RenderState>) => {
    if (renderState.variables) {
      dispatch({
        type: "updateGlobalVariables",
        globalVariables: Object.fromEntries(renderState.variables) as GlobalVariables,
      });
    }
    if (renderState.didSeek === true) {
      setSeekCount((count) => count + 1);
    }
  }, []);
  useEffect(() => {
    context.watch("variables");
  }, [context]);

  // unique across tabs so panels in different tabs don't replace each other's notifications
  const [notificationTag] = useState(randomUUID);

  // Shown in the settings; also follows changes made in the browser's site settings
  const [notificationPermission, setNotificationPermission] = useState(getNotificationPermission);
  useEffect(() => {
    let status: PermissionStatus | undefined;
    let unmounted = false;
    const update = () => {
      setNotificationPermission(getNotificationPermission());
    };
    // Missing in some browsers and test environments
    if ("permissions" in navigator) {
      navigator.permissions
        .query({ name: "notifications" })
        .then((result) => {
          if (!unmounted) {
            status = result;
            status.addEventListener("change", update);
          }
        })
        .catch(() => {});
    }
    return () => {
      unmounted = true;
      status?.removeEventListener("change", update);
    };
  }, []);
  const requestPermission = useCallback(() => {
    void requestNotificationPermission().then(setNotificationPermission);
  }, []);

  const settingsActionHandler = useCallback(
    (action: SettingsTreeAction) => {
      if (action.action === "update" && action.payload.path[0] === "rules") {
        const { path, value } = action.payload;
        if (path[2] === "alertSound") {
          playAlertSound(value as IndicatorAlertSound); // preview the selected tone
        } else if (path[2] === "alertNotify" && value === true) {
          requestPermission();
        }
      }
      if (action.action === "perform-node-action") {
        const { id, path } = action.payload;
        if (id === "request-notification-permission") {
          requestPermission();
          return;
        }
        if (id === "test-alert") {
          const rule = config.rules[Number(path[1])];
          if (rule) {
            void sendTestAlert(rule, config.path, notificationTag).then(() => {
              setNotificationPermission(getNotificationPermission());
            });
          }
          return;
        }
      }
      setConfig((prevConfig) => settingsActionReducer(prevConfig, action));
    },
    [config.path, config.rules, notificationTag, requestPermission],
  );

  const settingsTree = useMemo(
    () => buildSettingsTree(config, error?.message, notificationPermission),
    [config, error?.message, notificationPermission],
  );
  const colorScheme = usePathPanel({
    context,
    config,
    dispatch,
    parsedPath,
    actionHandler: settingsActionHandler,
    nodes: settingsTree,
    onRender,
  });

  const rawValue = toRawValue(latestMatchingQueriedData);

  const matchingRule = useMemo(() => getMatchingRule(rawValue, rules), [rawValue, rules]);

  // Alert only on transitions into a rule; seeks, rule edits and missing data just reset the baseline.
  const prevSnapshot = useRef<AlertSnapshot | undefined>(undefined);
  const prevFrame = useRef(frame);
  useEffect(() => {
    const isNewFrame = frame !== prevFrame.current;
    prevFrame.current = frame;
    const checksAll = isNewFrame && rules.some(isAlerting);
    const values = (checksAll ? (frame?.values ?? []) : []).map(({ value, receiveTime }) => ({
      value: toRawValue(value),
      receiveTime,
    }));
    const { alerts, snapshot } = getAlerts(
      prevSnapshot.current,
      // the reducer's path, which updates together with rawValue (config.path changes a render earlier)
      { rules, path: state.path, seekCount },
      // rawValue also changes without a message, e.g. with a variable: that is now, at no message
      [...values, { value: rawValue, receiveTime: undefined }],
    );
    prevSnapshot.current = snapshot;
    for (const [rule, receiveTime] of alerts) {
      if (!alertsMuted) {
        playAlertSound(rule.alertSound);
        if (rule.alertNotify === true) {
          showAlertNotification(config.path, rule.label, notificationTag);
        }
      }
      if (rule.alertClip === true) {
        void keepClip(context, rule, receiveTime);
      }
      if (rule.alertPause === true && context.unstable_pausePlayback?.(receiveTime) === true) {
        if (!context.panelElement.checkVisibility({ visibilityProperty: true })) {
          showToast(`Paused at “${rule.label}”`, { variant: "info" });
        }
        break; // later alerts come once playback goes on
      }
    }
  }, [
    alertsMuted,
    config.path,
    context,
    frame,
    notificationTag,
    rawValue,
    rules,
    seekCount,
    state.path,
  ]);

  const toggleMuted = useCallback(() => {
    setConfig((prev) => ({ ...prev, alertsMuted: prev.alertsMuted !== true }));
  }, []);

  const bulbColor = matchingRule?.color ?? fallbackColor ?? DEFAULT_FALLBACK_COLOR;
  const label = matchingRule?.label ?? fallbackLabel;
  const labels = useMemo(
    () => _.uniq([fallbackLabel, ...rules.map((rule) => rule.label)]),
    [fallbackLabel, rules],
  );
  const textColor = useMemo(() => {
    return style === "background" ? getContrastText(bulbColor) : bulbColor;
  }, [style, bulbColor]);

  return (
    <ThemeProvider isDark={colorScheme === "dark"}>
      <Stack fullHeight position="relative">
        <Stack
          className={classes.indicatorStack}
          style={style === "background" ? { backgroundColor: bulbColor } : undefined}
        >
          {style === "bulb" && <Bulb label={label} labels={labels} bulbColor={bulbColor} />}
          {style === "background" && <Background label={label} textColor={textColor} />}
        </Stack>
        {rules.some(hasAlert) && (
          <PanelIconButton
            button={INDICATOR_BUTTONS.muteAlerts}
            className={classes.muteButton}
            onClick={toggleMuted}
            aria-pressed={alertsMuted}
          >
            {alertsMuted ? <MuteIcon fontSize="small" /> : undefined}
          </PanelIconButton>
        )}
      </Stack>
    </ThemeProvider>
  );
}

type BulbProps = { label: string; labels: string[]; bulbColor: string };

const Bulb = memo(({ label, labels, bulbColor }: BulbProps) => {
  return (
    <Stack className={classes.stack}>
      <div
        className={classes.bulb}
        style={{ backgroundColor: bulbColor, color: bulbColor }}
        data-testid="bulb-indicator"
      />
      <div className={classes.labels}>
        {/* Room for the longest label, so that the bulb stays where it is when the label changes */}
        {labels.map((other) => (
          <Typography key={other} className={classes.room} data-label={other} />
        ))}
        <Typography className={classes.typography}>{label}</Typography>
      </div>
    </Stack>
  );
});
Bulb.displayName = "Bulb";

const Background = memo(({ label, textColor }: { label: string; textColor: string }) => {
  return (
    <Stack className={classes.stack} testId="background-indicator">
      <Typography className={classes.typography} style={{ color: textColor }}>
        {label}
      </Typography>
    </Stack>
  );
});
Background.displayName = "Background";
