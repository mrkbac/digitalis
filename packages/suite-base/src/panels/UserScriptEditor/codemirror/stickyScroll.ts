// SPDX-License-Identifier: MPL-2.0

import { foldable, syntaxTree } from "@codemirror/language";
import type { Line } from "@codemirror/state";
import { EditorView, ViewPlugin, type ViewUpdate } from "@codemirror/view";

import { appendCode } from "./theme";

const MAX_LINES = 5;
/** Lines may cover at most this part of the editor. */
const MAX_PART = 0.25;

/** The lines that start a block around the one at `top`, outermost first. */
function scopeLines(view: EditorView, top: number, max: number): Line[] {
  const { state } = view;
  let lines: Line[] = [];
  // Each line shown covers one more line of code, which can be in a deeper block
  for (let count = 0; count <= max; count++) {
    const covered = view.lineBlockAtHeight(top + count * view.defaultLineHeight);
    const found = new Map<number, Line>();
    let node = syntaxTree(state).resolveInner(covered.from, 1).parent;
    for (; node?.parent; node = node.parent) {
      const line = state.doc.lineAt(node.from);
      const range = foldable(state, line.from, line.to);
      if (line.from < covered.from && range && range.to > covered.from) {
        found.set(line.from, line);
      }
    }
    const next = [...found.values()].sort((a, b) => a.from - b.from).slice(0, count);
    if (next.length < count) {
      break;
    }
    lines = next;
  }
  return lines;
}

/** Keeps the first lines of the blocks around the visible code at the top. */
export const stickyScroll = ViewPlugin.fromClass(
  class {
    readonly #view: EditorView;
    readonly #dom: HTMLElement;
    #shown: string | undefined;

    public constructor(view: EditorView) {
      this.#view = view;
      this.#dom = view.dom.ownerDocument.createElement("div");
      this.#dom.className = "cm-stickyScroll";
      this.#dom.setAttribute("aria-hidden", "true");
      view.scrollDOM.after(this.#dom);
      view.scrollDOM.addEventListener("scroll", this.#schedule);
      this.#schedule();
    }

    public update(update: ViewUpdate): void {
      if (update.docChanged || update.geometryChanged || update.viewportChanged) {
        this.#schedule();
      }
    }

    public destroy(): void {
      this.#view.scrollDOM.removeEventListener("scroll", this.#schedule);
      this.#dom.remove();
    }

    readonly #schedule = () => {
      this.#view.requestMeasure({
        key: this,
        read: (view) => {
          const scroller = view.scrollDOM;
          const max = Math.min(
            MAX_LINES,
            Math.floor((scroller.clientHeight * MAX_PART) / view.defaultLineHeight),
          );
          const top = scroller.scrollTop - view.documentPadding.top;
          const gutters = scroller.querySelector(".cm-gutters");
          return {
            lines: top <= 0 ? [] : scopeLines(view, top, max),
            gutterWidth: gutters?.getBoundingClientRect().width ?? 0,
            top: scroller.offsetTop,
            right: scroller.offsetWidth - scroller.clientWidth,
            scrollLeft: scroller.scrollLeft,
          };
        },
        write: ({ lines, gutterWidth, top, right, scrollLeft }) => {
          this.#dom.style.display = lines.length === 0 ? "none" : "";
          this.#dom.style.top = `${top}px`;
          this.#dom.style.right = `${right}px`;
          const key = JSON.stringify([gutterWidth, scrollLeft, lines.map((l) => [l.from, l.text])]);
          if (key === this.#shown) {
            return;
          }
          this.#shown = key;
          this.#dom.replaceChildren(
            ...lines.map((line) => {
              const row = this.#dom.ownerDocument.createElement("div");
              row.className = "cm-stickyScroll-line";
              const number = this.#dom.ownerDocument.createElement("span");
              number.className = "cm-stickyScroll-number";
              number.textContent = String(line.number);
              // The number ends where the fold marks begin
              number.style.cssText = `width:${gutterWidth}px;padding-right:20px`;
              const code = this.#dom.ownerDocument.createElement("span");
              code.style.cssText = `padding-left:4px;margin-left:${-scrollLeft}px`;
              appendCode(code, line.text);
              row.append(number, code);
              row.addEventListener("click", () => {
                this.#view.dispatch({
                  selection: { anchor: line.from + /^\s*/.exec(line.text)![0]!.length },
                  effects: EditorView.scrollIntoView(line.from, { y: "start" }),
                });
                this.#view.focus();
              });
              return row;
            }),
          );
        },
      });
    };
  },
);
