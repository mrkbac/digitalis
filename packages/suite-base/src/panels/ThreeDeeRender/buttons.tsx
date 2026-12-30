// SPDX-License-Identifier: MPL-2.0

import type { PanelButton } from "@digitalis/suite-base/components/PanelButton";
import PublishPointIcon from "@digitalis/suite-base/components/PublishPointIcon";
import {
  CopyIcon,
  DownloadIcon,
  FitViewIcon,
  MeasureIcon as RulerIcon,
  MoveIcon,
  NavigateIcon,
  RestoreIcon,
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
      <RulerIcon fontSize="small" color={props.filled === true ? "primary" : undefined} />
    </div>
  );
}

function PublishIcon(): React.JSX.Element {
  return <PublishPointIcon fontSize="small" />;
}

const inspect = { id: "threeDeeInspect", icon: NavigateIcon, placement: "overlay" } as const;

export const THREE_DEE_BUTTONS = {
  inspect,
  zoomToData: { id: "threeDeeZoomToData", icon: FitViewIcon, placement: "overlay" },
  perspective: { id: "threeDeePerspective", icon: PerspectiveButtonLabel, placement: "overlay" },
  measure: { id: "threeDeeMeasure", icon: MeasureIcon, placement: "overlay" },
  measureFrames: {
    id: "threeDeeMeasureFrames",
    icon: RouteIcon,
    placement: "overlay",
  },
  adjustFrames: { id: "threeDeeAdjustFrames", icon: MoveIcon, placement: "overlay" },
  publish: { id: "threeDeePublish", icon: PublishIcon, placement: "overlay" },
} as const satisfies Record<string, PanelButton>;

export const IMAGE_BUTTONS = {
  inspect,
  resetView: { id: "imageResetView", icon: RestoreIcon, placement: "overlay" },
  copyImage: { id: "imageCopyImage", icon: CopyIcon, placement: "menu" },
  download: { id: "imageDownload", icon: DownloadIcon, placement: "menu" },
} as const satisfies Record<string, PanelButton>;
