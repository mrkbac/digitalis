// SPDX-License-Identifier: MPL-2.0

import { type EditorState, EditorSelection } from "@codemirror/state";
import { type Command, EditorView } from "@codemirror/view";
import { t } from "i18next";

import { promiseTimeout } from "@digitalis/den/async";

import type { Location, TextEdit } from "../scriptLanguage/types";
import { ask, type Pick, scriptFile } from "./host";

type Actions = {
  title: string;
  location: Location;
}[];

/** Runs `then` with the answer, unless the code has changed while waiting for it. */
function askThen<T>(
  view: EditorView,
  call: Parameters<typeof ask<T>>[1],
  then: (answer: T) => void,
): true {
  const { doc } = view.state;
  void ask(view.state, call).then((answer) => {
    if (answer != undefined && view.state.doc === doc) {
      then(answer);
    }
  });
  return true;
}

function pick(view: EditorView, options: Pick): void {
  view.state.facet(scriptFile)?.host.pick(view, options);
}

function applyEdits(view: EditorView, edits: TextEdit[], userEvent: string): void {
  if (edits.length > 0) {
    view.dispatch({ changes: edits, userEvent, scrollIntoView: true });
  }
}

function goTo(view: EditorView, location: Location): void {
  const file = view.state.facet(scriptFile);
  if (location.path === file?.path) {
    view.dispatch({
      selection: EditorSelection.range(location.from, location.to),
      effects: EditorView.scrollIntoView(location.from, { y: "center" }),
    });
    view.focus();
  } else {
    file?.host.openFile(location);
  }
}

function pickLocation(view: EditorView, placeholder: string, locations: Actions): void {
  const own = view.state.facet(scriptFile)?.path;
  const { head } = view.state.selection.main;
  const idOf = ({ path, from }: Location) => `${path}:${from}`;
  pick(view, {
    placeholder,
    emptyText: t("scriptEditor:noResults"),
    selectedIndex: locations.findIndex(
      ({ location: { path, from, to } }) => path === own && from <= head && head <= to,
    ),
    items: locations.map(({ title, location }) => ({
      id: idOf(location),
      title,
      group: `${location.path === own ? "" : `${location.path.split("/").at(-1)} `}${location.line}`,
      run: () => {
        goTo(view, location);
      },
    })),
    preview: new Map(
      locations
        .filter(({ location }) => location.path === own)
        .map(({ location }) => [idOf(location), location]),
    ),
  });
}

function cursorOf(state: EditorState): number {
  return state.selection.main.head;
}

export const goToReferences: Command = (view) =>
  askThen(
    view,
    async (language, path) => await language.references(path, cursorOf(view.state)),
    (locations) => {
      pickLocation(
        view,
        t("scriptEditor:referencesPlaceholder", { count: locations.length }),
        locations.map((location) => ({ title: location.lineText, location })),
      );
    },
  );

/** At a definition itself this lists where it is used, as VS Code does. */
export function goToDefinitionAt(view: EditorView, position: number): true {
  const own = view.state.facet(scriptFile)?.path;
  return askThen(
    view,
    async (language, path) => await language.definitions(path, position),
    (locations) => {
      const [first] = locations;
      if (!first) {
        return;
      }
      if (locations.length > 1) {
        pickLocation(
          view,
          t("scriptEditor:definitionsPlaceholder"),
          locations.map((location) => ({ title: location.lineText, location })),
        );
      } else if (first.path === own && first.from <= position && position <= first.to) {
        view.dispatch({ selection: { anchor: position } });
        goToReferences(view);
      } else {
        goTo(view, first);
      }
    },
  );
}

export const goToDefinition: Command = (view) => goToDefinitionAt(view, cursorOf(view.state));

export const goToSymbol: Command = (view) =>
  askThen(
    view,
    async (language, path) => await language.outline(path),
    (symbols) => {
      const { doc } = view.state;
      const path = view.state.facet(scriptFile)?.path ?? "";
      pickLocation(
        view,
        t("scriptEditor:symbolsPlaceholder"),
        symbols.map(({ name, depth, from, to }) => ({
          title: "\u2003".repeat(depth) + name,
          location: { path, from, to, line: doc.lineAt(from).number, lineText: name },
        })),
      );
    },
  );

export const goToLine: Command = (view) => {
  const { doc } = view.state;
  pick(view, {
    placeholder: t("scriptEditor:linePlaceholder", { count: doc.lines }),
    emptyText: t("scriptEditor:lineHint"),
    items: [],
    itemsOf: (query) => {
      const match = /^:?(\d+)(?:[:,](\d+))?$/.exec(query.trim());
      if (!match) {
        return [];
      }
      const line = doc.line(Math.min(Math.max(1, Number(match[1])), doc.lines));
      const column = Math.min(Math.max(1, Number(match[2] ?? 1)), line.length + 1);
      return [
        {
          id: "line",
          title: t("scriptEditor:goToLineAndColumn", { line: line.number, column }),
          run: () => {
            const anchor = line.from + column - 1;
            view.dispatch({
              selection: { anchor },
              effects: EditorView.scrollIntoView(anchor, { y: "center" }),
            });
            view.focus();
          },
        },
      ];
    },
  });
  return true;
};

export const quickFix: Command = (view) => {
  if (view.state.readOnly) {
    return false;
  }
  const { from, to } = view.state.selection.main;
  return askThen(
    view,
    async (language, path) => await language.codeActions(path, { from, to }),
    (actions) => {
      pick(view, {
        placeholder: t("scriptEditor:quickFixPlaceholder"),
        emptyText: t("scriptEditor:noQuickFixes"),
        items: actions.map(({ title, edits }) => ({
          id: title,
          title,
          run: () => {
            applyEdits(view, edits, "input.fix");
            view.focus();
          },
        })),
      });
    },
  );
};

export const renameSymbol: Command = (view) => {
  if (view.state.readOnly) {
    return false;
  }
  const position = cursorOf(view.state);
  return askThen(
    view,
    async (language, path) => {
      const target = await language.renameTarget(path, position);
      return { target };
    },
    ({ target }) => {
      if (!target) {
        pick(view, { placeholder: "", emptyText: t("scriptEditor:cannotRename"), items: [] });
        return;
      }
      pick(view, {
        placeholder: t("scriptEditor:renamePlaceholder", { name: target.name }),
        emptyText: t("scriptEditor:renameHint"),
        initialQuery: target.name,
        items: [],
        itemsOf: (query) => {
          const name = query.trim();
          return /^[\p{L}_$][\p{L}\d_$]*$/u.test(name)
            ? [
                {
                  id: "rename",
                  title: t("scriptEditor:renameTo", { from: target.name, to: name }),
                  run: () => {
                    view.focus();
                    askThen(
                      view,
                      async (language, path) => await language.rename(path, position, name),
                      (edits) => {
                        applyEdits(view, edits, "input.rename");
                      },
                    );
                  },
                },
              ]
            : [];
        },
      });
    },
  );
};

export const formatDocument: Command = (view) =>
  !view.state.readOnly &&
  askThen(
    view,
    async (language, path) => await language.format(path),
    (edits) => {
      applyEdits(view, edits, "input.format");
    },
  );

export const formatSelection: Command = (view) => {
  const { main } = view.state.selection;
  const from = view.state.doc.lineAt(main.from).from;
  const { to } = view.state.doc.lineAt(main.to);
  return (
    !view.state.readOnly &&
    askThen(
      view,
      async (language, path) => await language.format(path, { from, to }),
      (edits) => {
        applyEdits(view, edits, "input.format");
      },
    )
  );
};

export const organizeImports: Command = (view) =>
  !view.state.readOnly &&
  askThen(
    view,
    async (language, path) => await language.organizeImports(path),
    (edits) => {
      applyEdits(view, edits, "input.format");
    },
  );

/** Saving must not wait for a type checker that is stuck or still loading. */
const FORMAT_LIMIT = 3000;

/** Saves that wait for the formatter. */
const pendingSaves = new WeakMap<EditorView, () => void>();

/** Saves without waiting for the formatter any longer, before the view shows another file. */
export function finishSaving(view: EditorView): void {
  pendingSaves.get(view)?.();
}

/** Formats first where that is turned on. */
export const saveScript: Command = (view) => {
  const host = view.state.facet(scriptFile)?.host;
  if (!host) {
    return false;
  }
  if (view.state.readOnly) {
    return true;
  }
  const save = () => {
    pendingSaves.delete(view);
    host.save(view.state.doc.toString());
  };
  if (!host.isFormattedOnSave()) {
    save();
    return true;
  }
  const { doc } = view.state;
  pendingSaves.set(view, save);
  const isPending = () => pendingSaves.get(view) === save;
  void promiseTimeout(
    ask(view.state, async (language, path) => await language.format(path)),
    FORMAT_LIMIT,
  )
    .then((edits) => {
      if (isPending() && view.state.doc === doc) {
        applyEdits(view, edits ?? [], "input.format");
      }
    })
    .catch(console.error)
    .finally(() => {
      if (isPending()) {
        save();
      }
    });
  return true;
};
