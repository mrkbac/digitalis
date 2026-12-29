// SPDX-License-Identifier: MPL-2.0

import { closeCompletion, completionStatus } from "@codemirror/autocomplete";
import { type EditorState, StateEffect, StateField } from "@codemirror/state";
import {
  type Command,
  Decoration,
  EditorView,
  hoverTooltip,
  type PluginValue,
  showTooltip,
  type Tooltip,
  ViewPlugin,
  type ViewUpdate,
} from "@codemirror/view";

import type { HoverInfo, SignatureHelp, TextRange } from "../scriptLanguage/types";
import { goToDefinitionAt } from "./actions";
import { appendText, cardOf } from "./card";
import { ask } from "./host";
import { appendCode } from "./theme";

const HOVER_DELAY = 300;
const OCCURRENCES_DELAY = 150;

function hoverAt({ from, to, ...info }: HoverInfo): Tooltip {
  return { pos: from, end: to, above: true, create: () => ({ dom: cardOf(info) }) };
}

/** Views where the last input was a key or a tap: no pointer moves over the code. */
const withoutPointer = new WeakSet<EditorView>();
const watchPointer = EditorView.domEventObservers({
  keydown: (_event, view) => {
    withoutPointer.add(view);
  },
  pointerdown: ({ pointerType }, view) => {
    if (pointerType === "touch") {
      withoutPointer.add(view);
    }
  },
  pointermove: ({ pointerType }, view) => {
    if (pointerType !== "touch") {
      withoutPointer.delete(view);
    }
  },
});

const hoverOnPointer = hoverTooltip(
  async (view, position) => {
    if (withoutPointer.has(view)) {
      return null;
    }
    const info = await ask(
      view.state,
      async (language, path) => await language.hover(path, position),
    );
    return info && !withoutPointer.has(view) ? hoverAt(info) : null;
  },
  { hoverTime: HOVER_DELAY, hideOnChange: true },
);

const setCursorHover = StateEffect.define<HoverInfo | undefined>();

/** The same information at the cursor, asked for with a key or a button. */
const hoverAtCursor = StateField.define<Tooltip | null>({
  create: () => null,
  update: (value, transaction) => {
    for (const effect of transaction.effects) {
      if (effect.is(setCursorHover)) {
        return effect.value ? hoverAt(effect.value) : null;
      }
    }
    return transaction.docChanged || transaction.selection ? null : value;
  },
  provide: (field) => showTooltip.from(field),
});

export const showHover: Command = (view) => {
  const { state } = view;
  void ask(
    state,
    async (language, path) => await language.hover(path, state.selection.main.head),
  ).then((info) => {
    if (view.state.doc === state.doc) {
      view.dispatch({ effects: setCursorHover.of(info) });
    }
  });
  return true;
};

export const closeHover: Command = (view) => {
  if (!view.state.field(hoverAtCursor)) {
    return false;
  }
  view.dispatch({ effects: setCursorHover.of(undefined) });
  return true;
};

type ShownSignature = { help: SignatureHelp; index: number; pos: number };
const setSignature = StateEffect.define<ShownSignature | undefined>();

function renderSignature({ help, index }: ShownSignature): HTMLElement {
  const card = document.createElement("div");
  card.className = "cm-card";
  const signature = help.signatures[index]!;
  if (help.signatures.length > 1) {
    const count = document.createElement("div");
    count.className = "cm-card-count";
    count.textContent = `${index + 1} / ${help.signatures.length}`;
    card.append(count);
  }
  const code = document.createElement("div");
  code.className = "cm-card-code";
  const active = signature.parameters[help.activeParameter];
  if (active) {
    appendCode(code, signature.label.slice(0, active.from));
    const parameter = document.createElement("span");
    parameter.className = "cm-activeParameter";
    appendCode(parameter, signature.label.slice(active.from, active.to));
    code.append(parameter);
    appendCode(code, signature.label.slice(active.to));
  } else {
    appendCode(code, signature.label);
  }
  card.append(code);
  appendText(card, active?.documentation ?? "");
  appendText(card, signature.documentation);
  return card;
}

const signatureField = StateField.define<ShownSignature | undefined>({
  create: () => undefined,
  update: (value, transaction) => {
    for (const effect of transaction.effects) {
      if (effect.is(setSignature)) {
        return effect.value;
      }
    }
    return value && transaction.docChanged
      ? { ...value, pos: transaction.changes.mapPos(value.pos) }
      : value;
  },
  provide: (field) =>
    showTooltip.from(field, (shown) =>
      shown
        ? { pos: shown.pos, above: true, create: () => ({ dom: renderSignature(shown) }) }
        : null,
    ),
});

async function updateSignature(
  view: EditorView,
  { isRequested }: { isRequested: boolean },
): Promise<void> {
  const { state } = view;
  const { head } = state.selection.main;
  const help = await ask(state, async (language, path) => await language.signatureHelp(path, head));
  if (view.state.doc !== state.doc || view.state.selection.main.head !== head) {
    return;
  }
  const shown = view.state.field(signatureField);
  // Closed while waiting for the answer
  if (shown != undefined || (help != undefined && isRequested)) {
    view.dispatch({
      effects: setSignature.of(
        help && {
          help,
          pos: head,
          // Keeps the variant chosen with the arrow keys
          index:
            shown && shown.help.signatures.length === help.signatures.length
              ? Math.max(shown.index, help.activeSignature)
              : help.activeSignature,
        },
      ),
    });
  }
}

const signatureOnTyping = EditorView.updateListener.of((update) => {
  if (!update.docChanged && !update.selectionSet) {
    return;
  }
  const { head } = update.state.selection.main;
  const isTyped = update.transactions.some((transaction) => transaction.isUserEvent("input.type"));
  if (
    update.state.field(signatureField) ||
    (isTyped && /[(,<]/.test(update.state.sliceDoc(Math.max(0, head - 2), head)))
  ) {
    void updateSignature(update.view, { isRequested: isTyped });
  }
});

export const showSignature: Command = (view) => {
  void updateSignature(view, { isRequested: true });
  return true;
};

export const closeSignature: Command = (view) => {
  if (!view.state.field(signatureField)) {
    return false;
  }
  view.dispatch({ effects: setSignature.of(undefined) });
  return true;
};

export function hasPopup(state: EditorState): boolean {
  return (
    completionStatus(state) === "active" ||
    state.field(signatureField) != undefined ||
    state.field(hoverAtCursor) != undefined
  );
}

/** Closes the completions and hints together. */
export const closePopups: Command = (view) =>
  [closeCompletion, closeSignature, closeHover].map((close) => close(view)).includes(true);

const moveSignature =
  (step: 1 | -1): Command =>
  (view) => {
    const shown = view.state.field(signatureField);
    const count = shown?.help.signatures.length ?? 0;
    if (!shown || count < 2) {
      return false;
    }
    view.dispatch({
      effects: setSignature.of({ ...shown, index: (shown.index + step + count) % count }),
    });
    return true;
  };
export const nextSignature = moveSignature(1);
export const previousSignature = moveSignature(-1);

/** Decorations that an effect replaces and an edit removes. */
function createMarks(): {
  field: StateField<ReturnType<typeof Decoration.set>>;
  set: ReturnType<typeof StateEffect.define<{ range: TextRange; class: string }[]>>;
} {
  const set = StateEffect.define<{ range: TextRange; class: string }[]>();
  const field = StateField.define({
    create: () => Decoration.none,
    update: (value, transaction) => {
      for (const effect of transaction.effects) {
        if (effect.is(set)) {
          return Decoration.set(
            effect.value
              .filter(({ range }) => range.to > range.from)
              .map((mark) =>
                Decoration.mark({ class: mark.class }).range(mark.range.from, mark.range.to),
              ),
            true,
          );
        }
      }
      return transaction.docChanged ? Decoration.none : value;
    },
    provide: (shown) => EditorView.decorations.from(shown),
  });
  return { field, set };
}

const occurrences = createMarks();

/** Where else the name at the cursor is used. */
const occurrencesAtCursor = ViewPlugin.fromClass(
  class implements PluginValue {
    #timer: ReturnType<typeof setTimeout> | undefined;

    public update({ view, selectionSet, docChanged }: ViewUpdate): void {
      if (selectionSet || docChanged) {
        clearTimeout(this.#timer);
        this.#timer = setTimeout(() => {
          void this.#mark(view);
        }, OCCURRENCES_DELAY);
      }
    }

    public destroy(): void {
      clearTimeout(this.#timer);
    }

    async #mark(view: EditorView): Promise<void> {
      const { state } = view;
      const { main, ranges } = state.selection;
      const found =
        main.empty && ranges.length === 1
          ? await ask(state, async (language, path) => await language.highlights(path, main.head))
          : [];
      const isCurrent = view.state.doc === state.doc && view.state.selection.eq(state.selection);
      if (isCurrent && (found?.length !== 0 || state.field(occurrences.field).size > 0)) {
        view.dispatch({
          effects: occurrences.set.of(
            (found ?? []).map(({ isWrite, ...range }) => ({
              range,
              class: isWrite ? "cm-occurrence cm-occurrence-write" : "cm-occurrence",
            })),
          ),
        });
      }
    }
  },
);

const definitionLink = createMarks();
const isMac = /Mac|iPhone|iPad/.test(navigator.userAgent);
const hasLinkKey = (event: MouseEvent | KeyboardEvent) => (isMac ? event.metaKey : event.ctrlKey);

function wordAt(state: EditorState, position: number | null): TextRange | undefined {
  return (position != undefined ? state.wordAt(position) : undefined) ?? undefined;
}

/** Ctrl or Cmd turns the name under the pointer into a link to its definition. */
const definitionLinks = ViewPlugin.fromClass(
  class implements PluginValue {
    readonly #view: EditorView;
    #word: TextRange | undefined;

    public constructor(view: EditorView) {
      this.#view = view;
    }

    public show(word: TextRange | undefined): void {
      if (word?.from === this.#word?.from && word?.to === this.#word?.to) {
        return;
      }
      this.#word = word;
      const { state } = this.#view;
      void (async () => {
        const locations = word
          ? await ask(state, async (language, path) => await language.definitions(path, word.from))
          : [];
        if (this.#word === word && this.#view.state.doc === state.doc) {
          this.#view.dispatch({
            effects: definitionLink.set.of(
              word && locations?.length !== 0 ? [{ range: word, class: "cm-definitionLink" }] : [],
            ),
          });
        }
      })();
    }

    public destroy(): void {
      this.#word = undefined;
    }
  },
  {
    eventHandlers: {
      mousemove(event, view) {
        this.show(
          hasLinkKey(event)
            ? wordAt(view.state, view.posAtCoords({ x: event.clientX, y: event.clientY }))
            : undefined,
        );
      },
      mouseleave() {
        this.show(undefined);
      },
      keyup(event) {
        if (!hasLinkKey(event)) {
          this.show(undefined);
        }
      },
      mousedown(event, view) {
        if (event.button !== 0 || !hasLinkKey(event)) {
          return false;
        }
        const position = view.posAtCoords({ x: event.clientX, y: event.clientY });
        if (position == undefined) {
          return false;
        }
        this.show(undefined);
        goToDefinitionAt(view, position);
        return true;
      },
    },
  },
);

/** The hints belong to the cursor and would lie over what took the focus. */
const closeOnBlur = EditorView.domEventObservers({
  blur: (_event, view) => {
    closeSignature(view);
    closeHover(view);
  },
});

/** What the type checker knows about the code: hover, signatures, occurrences and links. */
export const typeInfo = [
  watchPointer,
  hoverOnPointer,
  hoverAtCursor,
  signatureField,
  signatureOnTyping,
  closeOnBlur,
  occurrences.field,
  occurrencesAtCursor,
  definitionLink.field,
  definitionLinks,
];
