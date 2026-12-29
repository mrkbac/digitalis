// SPDX-License-Identifier: MPL-2.0

import { useTranslation } from "react-i18next";

import { iconSize } from "@digitalis/theme";
import { ChevronRightIcon, ExpandMoreIcon } from "@digitalis/theme/src/icons";

import classes from "./TopicRow.module.css";
import { Unfolding } from "./unfoldTopics";

const stopPropagation = (event: React.SyntheticEvent) => {
  event.stopPropagation();
};

/** Shows or hides the fields below a topic or field. Keeps its place in a row without any. */
export function UnfoldButton({
  unfolding,
  label,
  onToggle,
}: {
  unfolding: Unfolding;
  label: string;
  onToggle: (() => void) | undefined;
}): React.JSX.Element {
  const { t } = useTranslation("topicList");
  if (!unfolding) {
    return <span className={classes.unfold} />;
  }
  const Icon = unfolding === "unfolded" ? ExpandMoreIcon : ChevronRightIcon;
  return (
    <button
      type="button"
      className={classes.unfold}
      aria-label={t("showFields", { name: label })}
      aria-expanded={unfolding === "unfolded"}
      onClick={(event) => {
        // Not a selection of the row
        event.stopPropagation();
        onToggle?.();
      }}
      onMouseDown={stopPropagation}
      onDoubleClick={stopPropagation}
    >
      <Icon style={{ fontSize: iconSize.base }} />
    </button>
  );
}
