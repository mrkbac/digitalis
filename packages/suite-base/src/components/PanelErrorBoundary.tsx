// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { Component, ErrorInfo, PropsWithChildren, ReactNode } from "react";

import ErrorDisplay from "@digitalis/suite-base/components/ErrorDisplay";
import Stack from "@digitalis/suite-base/components/Stack";
import {
  PanelErrorBoundaryProps,
  PanelErrorBoundaryState,
} from "@digitalis/suite-base/components/types";
import { Button, Link } from "@digitalis/suite-base/ui";

export default class PanelErrorBoundary extends Component<
  PropsWithChildren<PanelErrorBoundaryProps>,
  PanelErrorBoundaryState
> {
  public override state: PanelErrorBoundaryState = {
    currentError: undefined,
  };

  public override componentDidCatch(error: Error, errorInfo: ErrorInfo): void {
    this.setState({ currentError: { error, errorInfo } });

    if (this.props.onLogError) {
      this.props.onLogError(`Panel render error: ${error.message}`, error);
    }
  }

  public override render(): ReactNode {
    if (this.state.currentError) {
      return (
        <ErrorDisplay
          title="This panel encountered an unexpected error"
          error={this.state.currentError.error}
          errorInfo={this.state.currentError.errorInfo}
          content={
            <p>
              Something went wrong in this panel.{" "}
              <Link
                color="inherit"
                onClick={() => {
                  this.setState({ currentError: undefined });
                }}
              >
                Dismiss this error
              </Link>{" "}
              to continue using this panel. If the issue persists, try resetting the panel.
            </p>
          }
          actions={
            <>
              <Stack direction="row-reverse" gap={1}>
                <Button
                  variant="outlined"
                  color="secondary"
                  onClick={() => {
                    this.setState({ currentError: undefined });
                  }}
                >
                  Dismiss
                </Button>
                <Button
                  variant="outlined"
                  title="Reset panel settings to default values"
                  color="error"
                  onClick={() => {
                    this.setState({ currentError: undefined });
                    this.props.onResetPanel();
                  }}
                >
                  Reset panel
                </Button>
                <Button
                  variant="text"
                  title="Remove this panel from the layout"
                  color="error"
                  onClick={this.props.onRemovePanel}
                >
                  Remove panel
                </Button>
              </Stack>
            </>
          }
        />
      );
    }

    return this.props.children;
  }
}
