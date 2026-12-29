// SPDX-License-Identifier: MPL-2.0

import {
  autocompletion,
  type Completion,
  type CompletionContext,
  type CompletionResult,
  type CompletionSource,
  completeFromList,
  ifNotIn,
  insertCompletionText,
  pickedCompletion,
  snippet,
} from "@codemirror/autocomplete";
import { typescriptSnippets } from "@codemirror/lang-javascript";
import { syntaxTree } from "@codemirror/language";
import type { Text } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";

import type { CompletionItem, TextEdit } from "../scriptLanguage/types";
import { cardOf } from "./card";
import { ask } from "./host";

type ScriptCompletion = Completion & { sortText?: string };

/** TypeScript writes places to fill in as `$1` or `${1:name}`, CodeMirror as `${name}`. */
function toSnippet(text: string): string {
  return text
    .replaceAll(
      /\$\{\d+:([^}]*)\}|(?<!\\)\$\d+/g,
      (_match, name: string | undefined) => `\${${name ?? ""}}`,
    )
    .replaceAll("\\$", "$");
}

function sharedLength(a: Text, b: Text): number {
  const [first, second] = [a.toString(), b.toString()];
  let length = 0;
  while (length < first.length && first[length] === second[length]) {
    length++;
  }
  return length;
}

/** Adds the import of an accepted completion, unless the code before it has changed since. */
function addImport(view: EditorView, edits: TextEdit[], original: Text): void {
  const unchanged = sharedLength(original, view.state.doc);
  if (edits.length > 0 && edits.every(({ to }) => to <= unchanged)) {
    view.dispatch({ changes: edits, userEvent: "input.complete" });
  }
}

function toCompletion(item: CompletionItem, context: CompletionContext): ScriptCompletion {
  const { state } = context;
  const loadDetails = async () =>
    await ask(state, async (language) => await language.completionDetails(item.id));
  const { insert = item.label, isSnippet = false, range, importFrom } = item;
  return {
    label: item.label,
    type: item.kind,
    detail: importFrom,
    sortText: item.sortText,
    // Names that are already there come before those that would be imported
    boost: importFrom == undefined ? 0 : -20,
    info: async () => {
      const details = await loadDetails();
      return details ? cardOf(details) : null;
    },
    apply: (view, completion, wordFrom, to) => {
      const from = range?.from ?? wordFrom;
      // The range can end after the cursor, e.g. at the closing quote of a string
      const end = Math.max(to, range ? range.to + (to - context.pos) : to);
      if (isSnippet) {
        snippet(toSnippet(insert))(view, completion, from, end);
      } else {
        view.dispatch({
          ...insertCompletionText(view.state, insert, from, end),
          annotations: pickedCompletion.of(completion),
        });
      }
      if (importFrom != undefined) {
        void loadDetails().then((details) => {
          addImport(view, details?.edits ?? [], state.doc);
        });
      }
    },
  };
}

const completeScript: CompletionSource = async (context): Promise<CompletionResult | null> => {
  const { state, pos } = context;
  if (state.readOnly) {
    return null;
  }
  const word = context.matchBefore(/[A-Za-z_$][\w$]*/);
  const isInString = syntaxTree(state).resolveInner(pos, -1).name === "String";
  const isAfterTrigger = /[."'`/]$/.test(state.sliceDoc(Math.max(0, pos - 1), pos));
  if (
    !context.explicit &&
    !word &&
    !(isAfterTrigger && (isInString || state.sliceDoc(pos - 1, pos) === "."))
  ) {
    return null;
  }
  const items = await ask(state, async (language, path) => await language.completions(path, pos));
  if (!items || items.length === 0 || context.aborted) {
    return null;
  }
  const from = (isInString ? items[0]?.range?.from : undefined) ?? word?.from ?? pos;
  return {
    from,
    options: items.map((item) => toCompletion(item, context)),
    validFor: isInString ? /^[^"'`]*$/ : /^[\w$]*$/,
  };
};

const completeAnySnippet = ifNotIn(
  ["PropertyName", ".", "?.", "String", "TemplateString", "LineComment", "BlockComment", "JSXText"],
  completeFromList(
    typescriptSnippets.map((option) => ({ ...option, type: "snippet", boost: -10 })),
  ),
);

const completeSnippet: CompletionSource = async (context) =>
  context.state.readOnly ? null : await completeAnySnippet(context);

const compareText = (a: string, b: string, otherwise: number) =>
  a === b ? otherwise : a.localeCompare(b);

/** Completion from the type checker, with imports, and VS Code's snippets such as `for`. */
export const scriptCompletion = autocompletion({
  override: [completeScript, completeSnippet],
  // The keys are in the list of commands
  defaultKeymap: false,
  activateOnTypingDelay: 50,
  // The list appears without a delay here, so a key pressed at once is meant for it
  interactionDelay: 0,
  compareCompletions: (a: ScriptCompletion, b: ScriptCompletion) =>
    compareText(a.sortText ?? "z", b.sortText ?? "z", a.label.localeCompare(b.label)),
});
