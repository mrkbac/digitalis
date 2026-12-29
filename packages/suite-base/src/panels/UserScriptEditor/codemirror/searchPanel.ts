// SPDX-License-Identifier: MPL-2.0

import {
  getSearchQuery,
  openSearchPanel,
  search,
  SearchQuery,
  setSearchQuery,
} from "@codemirror/search";
import { type EditorState, Facet, StateEffect, StateField } from "@codemirror/state";
import { type Command, EditorView } from "@codemirror/view";

import type { TextRange } from "../scriptLanguage/types";

/** Counting stops here, as finding more would slow down typing. */
const MAX_COUNTED = 1000;
const MIN_FLOATING_WIDTH = 600;

const setReplaceShown = StateEffect.define<boolean>();
export const replaceShown = StateField.define<boolean>({
  create: () => false,
  update: (value, { effects }) =>
    effects.reduce((shown, effect) => (effect.is(setReplaceShown) ? effect.value : shown), value),
});

const setScope = StateEffect.define<TextRange | undefined>();
/** The part of the script that is searched, when not all of it. */
export const searchScope = StateField.define<TextRange | undefined>({
  create: () => undefined,
  update: (value, transaction) => {
    for (const effect of transaction.effects) {
      if (effect.is(setScope)) {
        return effect.value;
      }
    }
    return (
      value && {
        from: transaction.changes.mapPos(value.from, -1),
        to: transaction.changes.mapPos(value.to, 1),
      }
    );
  },
});

function isInScope(_match: string, state: EditorState, from: number, to: number): boolean {
  const scope = state.field(searchScope);
  return !scope || (from >= scope.from && to <= scope.to);
}

/** Told where to draw the search panel, or that it has closed. */
export const searchPanelHost = Facet.define<(element: HTMLElement | undefined) => void>();

/** The panel's content is drawn with React, see SearchPanel. */
export const searchPanel = [
  replaceShown,
  searchScope,
  search({
    top: true,
    createPanel: (view) => {
      const dom = view.dom.ownerDocument.createElement("div");
      return {
        dom,
        top: true,
        mount: () => {
          view.state.facet(searchPanelHost)[0]?.(dom);
        },
        destroy: () => {
          view.state.facet(searchPanelHost)[0]?.(undefined);
        },
      };
    },
  }),
  // Keeps results out from under the panel, which floats over the code
  EditorView.scrollMargins.of((view) => {
    const panels = view.dom.querySelector<HTMLElement>(".cm-panels-top");
    return panels && view.dom.clientWidth > MIN_FLOATING_WIDTH
      ? { top: panels.offsetHeight }
      : null;
  }),
];

export const toggleReplace: Command = (view) => {
  view.dispatch({ effects: setReplaceShown.of(!view.state.field(replaceShown)) });
  return true;
};

export const openReplacePanel: Command = (view) => {
  view.dispatch({ effects: setReplaceShown.of(!view.state.readOnly) });
  return openSearchPanel(view);
};

export function changeSearch(
  view: EditorView,
  change: Partial<
    Pick<SearchQuery, "search" | "replace" | "caseSensitive" | "wholeWord" | "regexp">
  >,
): void {
  const {
    search: text,
    replace,
    caseSensitive,
    wholeWord,
    regexp,
    test,
  } = getSearchQuery(view.state);
  view.dispatch({
    effects: setSearchQuery.of(
      new SearchQuery({ search: text, replace, caseSensitive, wholeWord, regexp, test, ...change }),
    ),
  });
}

/** Searches while typing: selects the next match from where the selection starts. */
export function searchFor(view: EditorView, text: string): void {
  changeSearch(view, { search: text });
  const { state } = view;
  const query = getSearchQuery(state);
  if (!query.valid) {
    return;
  }
  const { from } = state.selection.main;
  const next = query.getCursor(state, from).next();
  const match = next.done === true ? query.getCursor(state, 0, from).next() : next;
  if (match.done !== true) {
    view.dispatch({
      selection: { anchor: match.value.from, head: match.value.to },
      scrollIntoView: true,
      userEvent: "select.search",
    });
  }
}

/** Searches only the selected lines, or all of the script again. */
export function toggleSearchScope(view: EditorView): void {
  const { state } = view;
  const { main } = state.selection;
  const scope =
    state.field(searchScope) || main.empty
      ? undefined
      : { from: state.doc.lineAt(main.from).from, to: state.doc.lineAt(main.to).to };
  const { search: text, replace, caseSensitive, wholeWord, regexp } = getSearchQuery(state);
  view.dispatch({
    effects: [
      setScope.of(scope),
      setSearchQuery.of(
        new SearchQuery({
          search: text,
          replace,
          caseSensitive,
          wholeWord,
          regexp,
          test: scope && isInScope,
        }),
      ),
    ],
  });
}

/** How many matches there are and which one is selected, counted from 1. */
export function countMatches(state: EditorState): {
  count: number;
  current: number | undefined;
  isLimited: boolean;
} {
  const query = getSearchQuery(state);
  const { main } = state.selection;
  let count = 0;
  let current: number | undefined;
  if (query.valid) {
    const cursor = query.getCursor(state);
    for (
      let next = cursor.next();
      next.done !== true && count < MAX_COUNTED;
      next = cursor.next()
    ) {
      count++;
      if (next.value.from === main.from && next.value.to === main.to) {
        current = count;
      }
    }
  }
  return { count, current, isLimited: count === MAX_COUNTED };
}
