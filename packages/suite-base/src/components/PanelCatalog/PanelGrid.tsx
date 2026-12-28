// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// fil

import { useCallback } from "react";

import { PanelInfo } from "@digitalis/suite-base/context/PanelCatalogContext";

import classes from "./PanelGrid.module.css";
import { PanelGridCard } from "./PanelGridCard";
import { PanelSelection } from "./types";

type Props = {
  filteredPanels: PanelInfo[];
  onPanelSelect: (arg0: PanelSelection) => void;
  searchQuery?: string;
};

export function PanelGrid(props: Props): React.JSX.Element {
  const { filteredPanels, onPanelSelect, searchQuery = "" } = props;

  const displayPanelListItem = useCallback(
    (panelInfo: PanelInfo) => {
      const { title, type, config } = panelInfo;
      return (
        <PanelGridCard
          key={`${type}-${title}`}
          panel={panelInfo}
          searchQuery={searchQuery}
          onClick={() => {
            onPanelSelect({ type, config });
          }}
        />
      );
    },
    [onPanelSelect, searchQuery],
  );

  return <div className={classes.grid}>{filteredPanels.map(displayPanelListItem)}</div>;
}
