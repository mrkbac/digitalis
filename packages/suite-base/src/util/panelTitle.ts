// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { PanelCatalog } from "@digitalis/suite-base/context/PanelCatalogContext";
import { getPanelTypeFromId } from "@digitalis/suite-base/util/layout";

/** The tab title of a panel: its custom title, else the title of its panel type. */
export function panelTitle(
  panelId: string,
  customTitle: unknown,
  panelCatalog: PanelCatalog,
): string {
  if (typeof customTitle === "string" && customTitle !== "") {
    return customTitle;
  }
  const type = getPanelTypeFromId(panelId);
  return panelCatalog.getPanelByType(type)?.title ?? type;
}
