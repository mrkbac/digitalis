// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { ErrorInfo, useMemo, useState } from "react";

import Stack from "@digitalis/suite-base/components/Stack";
import { Divider, Link, Typography } from "@digitalis/suite-base/ui";
import { fontWeight } from "@digitalis/theme";

import classes from "./ErrorDisplay.module.css";

function ErrorStacktrace({ stack }: { stack: string }) {
  const lines = stack
    .trim()
    .replace(/^\s*at /gm, "")
    .split("\n")
    .map((line) => line.trim());
  return (
    <pre className={classes.errorDetailStack}>
      {lines.map((line, i) => {
        const match = /^(.+)\s(\(.+$)/.exec(line);
        if (!match) {
          return line + "\n";
        }
        return (
          <span key={i}>
            <span>{match[1]} </span>
            <span>{match[2]}</span>
            {"\n"}
          </span>
        );
      })}
    </pre>
  );
}

type ErrorDisplayProps = {
  title?: string;
  error?: Error;
  errorInfo?: ErrorInfo;
  content?: React.JSX.Element;
  actions?: React.JSX.Element;
};

function ErrorDisplay(props: ErrorDisplayProps): React.JSX.Element {
  const { error, errorInfo } = props;

  const [showErrorDetails, setShowErrorDetails] = useState(false);

  const errorDetails = useMemo(() => {
    if (!showErrorDetails) {
      return null;
    }

    let stackWithoutMessage = error?.stack ?? "";
    const errorString = error?.toString() ?? "";
    if (stackWithoutMessage.startsWith(errorString)) {
      stackWithoutMessage = stackWithoutMessage.substring(errorString.length);
    }

    return (
      <div>
        <Typography style={{ fontWeight: fontWeight.strong }}>Error stack:</Typography>
        <ErrorStacktrace stack={stackWithoutMessage} />
        {errorInfo && (
          <>
            <Typography style={{ fontWeight: fontWeight.strong }}>Component stack:</Typography>
            <ErrorStacktrace stack={`${errorInfo.componentStack}`} />
          </>
        )}
      </div>
    );
  }, [error, errorInfo, showErrorDetails]);

  return (
    <div className={classes.grid}>
      <Stack gap={2} paddingBottom={2}>
        <Stack>
          <Typography variant="h4" gutterBottom>
            {props.title ?? "The app encountered an unexpected error"}
          </Typography>
          <Typography variant="body1">{props.content}</Typography>
        </Stack>
        <Divider />
        <Typography variant="subtitle2" component="code" style={{ fontWeight: fontWeight.strong }}>
          {error?.message}
        </Typography>
        <Link
          color="secondary"
          onClick={() => {
            setShowErrorDetails(!showErrorDetails);
          }}
        >
          {showErrorDetails ? "Hide" : "Show"} details
        </Link>
      </Stack>
      {errorDetails && <div className={classes.errorDetailContainer}>{errorDetails}</div>}
      {!errorDetails && <div />}
      <div className={classes.actions}>{props.actions}</div>
    </div>
  );
}

export default ErrorDisplay;
