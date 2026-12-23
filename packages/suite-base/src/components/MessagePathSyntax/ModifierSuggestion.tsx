// SPDX-License-Identifier: MPL-2.0

import { makeStyles } from "tss-react/mui";

import { modifierDocs } from "@digitalis/message-path";
import { HighlightChars } from "@digitalis/suite-base/components/HighlightChars";

const useStyles = makeStyles()((theme) => ({
  root: {
    display: "flex",
    alignItems: "center",
    gap: theme.spacing(1.5),
    minWidth: 0,
    width: "100%",
  },
  // The list sets a tiny line height, which would clip the overflow box
  help: {
    lineHeight: 1.4,
    color: theme.palette.text.secondary,
    overflow: "hidden",
    textOverflow: "ellipsis",
  },
}));

/** A function in the autocomplete list, e.g. `round(2)`, with what it does. */
export function ModifierSuggestion(props: {
  suggestion: string;
  indices: ReadonlySet<number>;
}): React.JSX.Element {
  const { suggestion, indices } = props;
  const { classes } = useStyles();
  const docs = modifierDocs(suggestion);
  const help = docs?.help.replaceAll("`", "");
  return (
    <span className={classes.root} title={docs && `${help}\n${docs.example}`}>
      <HighlightChars str={suggestion} indices={indices} />
      <span className={classes.help}>{help}</span>
    </span>
  );
}
