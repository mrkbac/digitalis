// SPDX-License-Identifier: MPL-2.0

import PanelLayout from "@digitalis/suite-base/components/PanelLayout";
import SinglePanelLayout from "@digitalis/suite-base/components/SinglePanelLayout";

export type PanelAreaProps = {
  /** One panel at a time, for a narrow window */
  isSingle: boolean;
  /** Where the tab bar of the single panel goes */
  barContainer: HTMLElement | null;
};

/** The panels of the workspace. Show it with LazyPanelArea: it brings all of dockview. */
export default function PanelArea({ isSingle, barContainer }: PanelAreaProps): React.JSX.Element {
  return isSingle ? <SinglePanelLayout barContainer={barContainer} /> : <PanelLayout />;
}
