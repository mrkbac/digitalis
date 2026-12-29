// SPDX-License-Identifier: MPL-2.0

import { forEachDiagnostic, setDiagnosticsEffect } from "@codemirror/lint";
import { getSearchQuery, searchPanelOpen, setSearchQuery } from "@codemirror/search";
import { type EditorView, ViewPlugin, type ViewUpdate } from "@codemirror/view";

const COLORS = { error: "var(--error)", warning: "var(--warning)", info: "var(--info)" };
const MAX_MATCHES = 500;

/** Marks at the right edge where problems and search results are in the whole script. */
export const overviewRuler = ViewPlugin.fromClass(
  class {
    readonly #view: EditorView;
    readonly #dom: HTMLElement;

    public constructor(view: EditorView) {
      this.#view = view;
      this.#dom = view.dom.ownerDocument.createElement("div");
      this.#dom.className = "cm-overviewRuler";
      this.#dom.setAttribute("aria-hidden", "true");
      view.scrollDOM.after(this.#dom);
      this.#draw();
    }

    public update(update: ViewUpdate): void {
      const isNew = update.transactions.some(({ effects }) =>
        effects.some((effect) => effect.is(setDiagnosticsEffect) || effect.is(setSearchQuery)),
      );
      if (
        isNew ||
        update.docChanged ||
        update.geometryChanged ||
        searchPanelOpen(update.startState) !== searchPanelOpen(update.state)
      ) {
        this.#draw();
      }
    }

    public destroy(): void {
      this.#dom.remove();
    }

    #draw(): void {
      this.#view.requestMeasure({
        key: this,
        read: (view) => {
          const marks = new Map<string, { top: number; color: string }>();
          const { contentHeight } = view;
          const add = (position: number, color: string) => {
            const top = Math.round((view.lineBlockAt(position).top / contentHeight) * 1000) / 10;
            marks.set(`${top}${color}`, { top, color });
          };
          const { state } = view;
          const query = getSearchQuery(state);
          if (searchPanelOpen(state) && query.valid) {
            const cursor = query.getCursor(state);
            for (let i = 0, next = cursor.next(); i < MAX_MATCHES && next.done !== true; i++) {
              add(next.value.from, "var(--code-match-selected)");
              next = cursor.next();
            }
          }
          forEachDiagnostic(state, ({ severity }, from) => {
            if (severity !== "hint") {
              add(from, COLORS[severity]);
            }
          });
          return {
            marks: [...marks.values()],
            isScrolling: contentHeight > view.scrollDOM.clientHeight,
          };
        },
        write: ({ marks, isScrolling }, view) => {
          this.#dom.style.top = `${view.scrollDOM.offsetTop}px`;
          this.#dom.replaceChildren(
            ...marks.map(({ top, color }) => {
              const mark = this.#dom.ownerDocument.createElement("div");
              // Beside the line itself while all of the script is in view
              mark.style.cssText = `background:${color};top:${
                isScrolling ? `${top}%` : `${(top / 100) * view.contentHeight}px`
              }`;
              return mark;
            }),
          );
        },
      });
    }
  },
);
