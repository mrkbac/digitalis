// SPDX-License-Identifier: MPL-2.0

import { modifierDocs } from "@digitalis/message-path";
import { HighlightChars } from "@digitalis/suite-base/components/HighlightChars";

import classes from "./ModifierSuggestion.module.css";

/** A function in the autocomplete list, e.g. `round(2)`, with what it does. */
export function ModifierSuggestion(props: {
  suggestion: string;
  indices: ReadonlySet<number>;
}): React.JSX.Element {
  const { suggestion, indices } = props;
  const docs = modifierDocs(suggestion);
  const help = docs?.help.replaceAll("`", "");
  return (
    <span className={classes.root} title={docs && `${help}\n${docs.example}`}>
      <HighlightChars str={suggestion} indices={indices} />
      <span className={classes.help}>{help}</span>
    </span>
  );
}
