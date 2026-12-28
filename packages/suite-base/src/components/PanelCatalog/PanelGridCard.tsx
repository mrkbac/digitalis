// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { useCallback } from "react";

import { fuzzyPositions, HighlightChars } from "@digitalis/suite-base/components/HighlightChars";
import Stack from "@digitalis/suite-base/components/Stack";
import { PanelInfo } from "@digitalis/suite-base/context/PanelCatalogContext";
import { Card, CardActionArea, CardContent, CardMedia, Typography } from "@digitalis/suite-base/ui";
import { ExtensionIcon } from "@digitalis/theme/src/icons";

import classes from "./PanelGridCard.module.css";

type Props = {
  panel: PanelInfo;
  searchQuery: string;
  onClick: () => void;
};

export function PanelGridCard(props: Props): React.JSX.Element {
  const { searchQuery, panel, onClick } = props;

  const Icon = panel.icon ?? ExtensionIcon;
  const targetString = panel.extensionNamespace
    ? `${panel.title} [${panel.extensionNamespace}]`
    : panel.title;

  const onClickWithStopPropagation = useCallback(
    (event: React.MouseEvent) => {
      event.stopPropagation();
      onClick();
    },
    [onClick],
  );

  return (
    <Card className={classes.fullHeight}>
      <CardActionArea onClick={onClickWithStopPropagation} className={classes.fullHeight}>
        <Stack fullHeight>
          {panel.thumbnail != undefined ? (
            <CardMedia image={panel.thumbnail} alt={panel.title} />
          ) : (
            <div className={classes.imagePlaceholder} />
          )}
          <CardContent className={classes.cardContent}>
            <Typography variant="subtitle2" gutterBottom className={classes.title}>
              <Icon className={classes.icon} fontSize="small" />
              <span data-testid={`panel-grid-card ${panel.title}`}>
                <HighlightChars
                  str={targetString}
                  indices={fuzzyPositions(targetString, searchQuery)}
                  highlightClassName={classes.highlight}
                />
              </span>
            </Typography>
            <Typography variant="body2" color="textSecondary">
              <HighlightChars
                str={panel.description ?? ""}
                indices={fuzzyPositions(panel.description ?? "", searchQuery)}
                highlightClassName={classes.highlight}
              />
            </Typography>
          </CardContent>
        </Stack>
      </CardActionArea>
    </Card>
  );
}
