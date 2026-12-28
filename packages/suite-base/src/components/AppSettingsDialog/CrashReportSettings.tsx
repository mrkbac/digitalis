// SPDX-License-Identifier: MPL-2.0

import { Checkbox, FormControlLabel, Link, Typography } from "@mui/material";
import { useEffect, useState } from "react";
import { makeStyles } from "tss-react/mui";

import { AppSetting } from "@digitalis/suite-base/AppSetting";
import Stack from "@digitalis/suite-base/components/Stack";
import { APP_CONFIG } from "@digitalis/suite-base/constants/config";
import { useAppConfigurationValue } from "@digitalis/suite-base/hooks/useAppConfigurationValue";
import { crashReports } from "@digitalis/suite-base/i18n/en/crashReports";
import { CrashReport, describeApp } from "@digitalis/suite-base/util/crashReport";
import { listenToLastCrash, readLastCrash } from "@digitalis/suite-base/util/crashReporter";
import { customTypography } from "@digitalis/theme";

import { useStyles as useDialogStyles } from "./AppSettingsDialog.style";

const useStyles = makeStyles()((theme) => ({
  details: {
    // Lines up with the checkbox label
    paddingLeft: theme.spacing(3.75),
  },
  report: {
    margin: 0,
    maxWidth: "100%",
    padding: theme.spacing(1),
    overflowX: "auto",
    fontFamily: customTypography.fontMonospace,
    fontSize: theme.typography.caption.fontSize,
    backgroundColor: theme.palette.action.hover,
    borderRadius: theme.shape.borderRadius,
  },
}));

function createExample(): CrashReport {
  return {
    ...describeApp(APP_CONFIG.version),
    source: "render",
    error: "TypeError",
    reason: "undefined-value",
    frames: ["main.0123456789abcdef.js:1:48213"],
  };
}

export default function CrashReportSettings(): React.JSX.Element {
  const { classes: dialogClasses } = useDialogStyles();
  const { classes } = useStyles();
  const [isOn = false, setIsOn] = useAppConfigurationValue<boolean>(AppSetting.CRASH_REPORTS);
  const [isShown, setIsShown] = useState(false);
  const [lastCrash, setLastCrash] = useState(readLastCrash);

  useEffect(() => listenToLastCrash(setLastCrash), []);

  return (
    <Stack>
      <FormControlLabel
        className={dialogClasses.formControlLabel}
        control={
          <Checkbox
            className={dialogClasses.checkbox}
            checked={isOn}
            onChange={(_, checked) => {
              void setIsOn(checked);
            }}
          />
        }
        label={crashReports.label}
      />
      <Stack gap={1} alignItems="flex-start" className={classes.details}>
        <Typography variant="body2" color="text.secondary">
          {crashReports.description}
        </Typography>
        <Link
          component="button"
          variant="body2"
          aria-expanded={isShown}
          onClick={() => {
            setIsShown(!isShown);
          }}
        >
          {isShown ? crashReports.hide : crashReports.show}
        </Link>
        {isShown && (
          <>
            <Typography variant="body2">
              {lastCrash == undefined
                ? crashReports.example
                : lastCrash.isSendAttempted
                  ? crashReports.sendAttempted
                  : crashReports.notSent}
            </Typography>
            <pre className={classes.report}>
              {JSON.stringify(lastCrash?.report ?? createExample(), undefined, 2)}
            </pre>
            <Typography variant="body2" color="text.secondary">
              {crashReports.requestLog}
            </Typography>
          </>
        )}
      </Stack>
    </Stack>
  );
}
