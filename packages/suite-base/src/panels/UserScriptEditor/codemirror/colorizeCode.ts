// SPDX-License-Identifier: MPL-2.0

import { syntaxTree } from "@codemirror/language";
import { type Range, RangeSet } from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  type EditorView,
  ViewPlugin,
  type ViewUpdate,
} from "@codemirror/view";
import type { SyntaxNode } from "@lezer/common";

import { PRIMITIVES } from "./theme";

const OPEN = new Set(["(", "[", "{"]);
const CLOSE = new Set([")", "]", "}"]);
const bracketMarks = [0, 1, 2].map((level) => Decoration.mark({ class: `cm-bracket-${level}` }));
const keywordLikeMark = Decoration.mark({ class: "cm-keywordLike" });
const typeLikeMark = Decoration.mark({ class: "cm-typeLike" });

/** How many other pairs of brackets the brackets directly in this node are in. */
function bracketDepth(node: SyntaxNode): number {
  let depth = 0;
  for (let parent = node.parent; parent; parent = parent.parent) {
    for (let child = parent.firstChild; child; child = child.nextSibling) {
      if (OPEN.has(child.name)) {
        // In `if (a) { b }` the block comes after the brackets, not in them
        let close = child.nextSibling;
        while (close && !CLOSE.has(close.name)) {
          close = close.nextSibling;
        }
        if (child.from < node.from && (!close || close.to >= node.to)) {
          depth++;
        }
        break;
      }
    }
  }
  return depth;
}

function decorate(view: EditorView): DecorationSet {
  const marks: Range<Decoration>[] = [];
  for (const { from, to } of view.visibleRanges) {
    syntaxTree(view.state).iterate({
      from,
      to,
      enter: (ref) => {
        if (OPEN.has(ref.name) || CLOSE.has(ref.name)) {
          const parent = ref.node.parent;
          if (parent) {
            marks.push(
              bracketMarks[bracketDepth(parent) % bracketMarks.length]!.range(ref.from, ref.to),
            );
          }
        } else if (
          (ref.name === "VariableName" || ref.name === "VariableDefinition") &&
          /^[A-Z]/.test(view.state.sliceDoc(ref.from, ref.from + 1))
        ) {
          // Imported types are plain names to the parser
          marks.push(typeLikeMark.range(ref.from, ref.to));
        } else if (
          ref.name === "TypeName" &&
          PRIMITIVES.has(view.state.sliceDoc(ref.from, ref.to))
        ) {
          marks.push(keywordLikeMark.range(ref.from, ref.to));
        }
      },
    });
  }
  return RangeSet.of(marks, true);
}

/** Colors brackets by their depth, and names that start with a capital letter as types. */
export const colorizeCode = ViewPlugin.fromClass(
  class {
    public decorations: DecorationSet;

    public constructor(view: EditorView) {
      this.decorations = decorate(view);
    }

    public update(update: ViewUpdate): void {
      if (
        update.docChanged ||
        update.viewportChanged ||
        syntaxTree(update.startState) !== syntaxTree(update.state)
      ) {
        this.decorations = decorate(update.view);
      }
    }
  },
  { decorations: ({ decorations }) => decorations },
);
