// SPDX-License-Identifier: MPL-2.0

import { useTranslation } from "react-i18next";

import type { PanelButton } from "@digitalis/suite-base/components/PanelButton";
import PublishPointIcon from "@digitalis/suite-base/components/PublishPointIcon";
import {
  CopyIcon,
  DownloadIcon,
  FitViewIcon,
  FocusIcon,
  NavigateIcon,
  RouteIcon,
} from "@digitalis/theme/src/icons";

import PerspectiveButtonLabel from "./PerspectiveButtonLabel";

const measureIconStyle = {
  display: "flex",
  justifyContent: "center",
  alignItems: "center",
} as const;

/** The measure tool's icon, filled while measuring. */
export function MeasureIcon(props: {
  filled?: boolean;
  fontSize?: "small" | "inherit";
}): React.JSX.Element {
  return (
    <div style={measureIconStyle}>
      <FocusIcon fontSize="small" color={props.filled === true ? "primary" : undefined} />
    </div>
  );
}

function PublishIcon(): React.JSX.Element {
  return <PublishPointIcon fontSize="small" />;
}

/** The text the reset view button shows in place of an icon. */
function ResetViewLabel(): React.JSX.Element {
  const { t } = useTranslation("panelButtons");
  return <>{t("imageResetView.title")}</>;
}

const inspect = { id: "threeDeeInspect", icon: NavigateIcon, placement: "overlay" } as const;

export const THREE_DEE_BUTTONS = {
  inspect,
  perspective: { id: "threeDeePerspective", icon: PerspectiveButtonLabel, placement: "overlay" },
  zoomToData: { id: "threeDeeZoomToData", icon: FitViewIcon, placement: "overlay" },
  measure: { id: "threeDeeMeasure", icon: MeasureIcon, placement: "overlay" },
  measureFrames: {
    id: "threeDeeMeasureFrames",
    icon: RouteIcon,
    placement: "overlay",
  },
  publish: { id: "threeDeePublish", icon: PublishIcon, placement: "overlay" },
} as const satisfies Record<string, PanelButton>;

export const IMAGE_BUTTONS = {
  inspect,
  download: { id: "imageDownload", icon: DownloadIcon, placement: "overlay" },
  copyImage: { id: "imageCopyImage", icon: CopyIcon, placement: "overlay" },
  resetView: { id: "imageResetView", icon: ResetViewLabel, placement: "overlay" },
} as const satisfies Record<string, PanelButton>;
