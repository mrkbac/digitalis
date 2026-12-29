// SPDX-License-Identifier: MPL-2.0

import { type Diagnostic, linter } from "@codemirror/lint";
import { StateEffect } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { t } from "i18next";

import { quickFix } from "./actions";
import { ask } from "./host";

/** The types a script can use have changed, e.g. with the opened recording. */
export const typesChanged = StateEffect.define<undefined>();

const TAG_CLASSES = { unused: "cm-unusedCode", deprecated: "cm-deprecatedCode" };

/** A problem's text and a button for its fixes. */
function renderProblem(view: EditorView, message: string, from: number): Node {
  const fragment = document.createDocumentFragment();
  const text = document.createElement("span");
  text.className = "cm-diagnosticText";
  text.textContent = message;
  fragment.append(text);
  if (!view.state.readOnly) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "cm-diagnosticFix";
    button.textContent = t("scriptEditor:quickFix");
    button.addEventListener("click", () => {
      view.dispatch({ selection: { anchor: from } });
      quickFix(view);
    });
    fragment.append(button);
  }
  return fragment;
}

/** Marks what the type checker finds, shortly after typing stops. */
export const scriptDiagnostics = linter(
  async (view) => {
    const { state } = view;
    const found = await ask(state, async (language, path) => await language.diagnostics(path));
    return (found ?? []).map(({ from, to, severity, message, code, tag }): Diagnostic => {
      const start = Math.min(from, state.doc.length);
      return {
        from: start,
        to: Math.min(Math.max(to, start + 1), state.doc.length),
        severity,
        message: `${message} ts(${code})`,
        markClass: tag && TAG_CLASSES[tag],
        renderMessage: (current) => renderProblem(current, `${message} ts(${code})`, start),
      };
    });
  },
  {
    delay: 300,
    needsRefresh: ({ transactions }) =>
      transactions.some(({ effects }) => effects.some((effect) => effect.is(typesChanged))),
  },
);
