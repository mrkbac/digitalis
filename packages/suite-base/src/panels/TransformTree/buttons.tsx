// SPDX-License-Identifier: MPL-2.0

import { useTranslation } from "react-i18next";

import type { PanelButton } from "@digitalis/suite-base/components/PanelButton";
import { CloseIcon } from "@digitalis/theme/src/icons";

function MeasureFromLabel(): React.JSX.Element {
  const { t } = useTranslation("threeDee");
  return <>{t("frameMeasureFromBadge")}</>;
}

function MeasureToLabel(): React.JSX.Element {
  const { t } = useTranslation("threeDee");
  return <>{t("frameMeasureToBadge")}</>;
}

export const TRANSFORM_TREE_BUTTONS = {
  measureFrom: { id: "transformTreeMeasureFrom", icon: MeasureFromLabel, placement: "inline" },
  measureTo: { id: "transformTreeMeasureTo", icon: MeasureToLabel, placement: "inline" },
  closeEditor: { id: "transformTreeCloseEditor", icon: CloseIcon, placement: "inline" },
} as const satisfies Record<string, PanelButton>;
