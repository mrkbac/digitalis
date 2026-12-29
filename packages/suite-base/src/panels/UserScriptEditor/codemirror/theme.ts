// SPDX-License-Identifier: MPL-2.0

import { typescriptLanguage } from "@codemirror/lang-javascript";
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import type { Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { highlightCode, tags } from "@lezer/highlight";

// The colors that scripts had in the former editor
const DARK = {
  "--code-bracket-1": "#ffd700",
  "--code-bracket-2": "#da70d6",
  "--code-bracket-3": "#179fff",
  "--code-comment": "#8b86a3",
  "--code-invalid": "#f44747",
  "--code-keyword": "#e05ffa",
  "--code-number": "#b5cea8",
  "--code-string": "#eba800",
  "--code-type": "#3dc9b0",
};
const LIGHT = {
  "--code-bracket-1": "#0431fa",
  "--code-bracket-2": "#319331",
  "--code-bracket-3": "#7b3814",
  "--code-comment": "#008000",
  "--code-invalid": "#cd3131",
  "--code-keyword": "#0000ff",
  "--code-number": "#098658",
  "--code-string": "#a31515",
  "--code-type": "#007a7a",
};

/** Types that VS Code colors as keywords. */
export const PRIMITIVES = new Set(
  "any bigint boolean never null number object string symbol undefined unknown void".split(" "),
);

const highlightStyle = HighlightStyle.define([
  { tag: tags.comment, color: "var(--code-comment)" },
  { tag: [tags.string, tags.special(tags.string), tags.regexp], color: "var(--code-string)" },
  { tag: [tags.number], color: "var(--code-number)" },
  {
    tag: [
      tags.keyword,
      tags.modifier,
      tags.bool,
      tags.null,
      tags.self,
      tags.standard(tags.typeName),
    ],
    color: "var(--code-keyword)",
  },
  { tag: [tags.typeName, tags.className, tags.namespace], color: "var(--code-type)" },
  { tag: tags.invalid, color: "var(--code-invalid)" },
]);

const SQUIGGLE_HEIGHT = "3px";
const squiggle = (color: string) => ({
  backgroundImage: "none",
  textDecoration: `underline wavy ${color} 1px`,
  textUnderlineOffset: SQUIGGLE_HEIGHT,
  textDecorationSkipInk: "none",
  paddingBottom: "0",
});

const layout = EditorView.theme({
  "&": {
    height: "100%",
    color: "var(--text-primary)",
    backgroundColor: "var(--background-default)",
    fontSize: "var(--font-reading)",
  },
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": {
    fontFamily: "var(--font-mono), monospace",
    lineHeight: "20px",
    // Code has no ligatures, so that the cursor can stand between any two characters
    fontVariantLigatures: "none",
  },
  // Lets the last line scroll up, away from the keyboard and the panels below
  ".cm-content": { paddingBottom: "40%", caretColor: "var(--text-primary)" },
  ".cm-line": { paddingInline: "4px 16px" },
  ".cm-cursor, .cm-dropCursor": { borderLeft: "2px solid var(--text-primary)" },
  "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground":
    { background: "var(--code-selection)" },
  ".cm-activeLine": { backgroundColor: "var(--action-hover)" },
  ".cm-activeLineGutter": { backgroundColor: "transparent", color: "var(--text-primary)" },

  ".cm-gutters": {
    backgroundColor: "var(--background-default)",
    color: "var(--text-secondary)",
    border: "none",
  },
  ".cm-lineNumbers .cm-gutterElement": { minWidth: "32px", paddingInline: "8px 4px" },
  ".cm-foldGutter .cm-gutterElement": { width: "16px", cursor: "pointer", textAlign: "center" },
  ".cm-foldMark": {
    display: "inline-flex",
    verticalAlign: "middle",
    transition: "var(--transition-hover)",
  },
  ".cm-foldMark-open": { opacity: 0 },
  ".cm-gutters:hover .cm-foldMark-open": { opacity: 1 },
  "@media (hover: none)": { ".cm-foldMark-open": { opacity: 1 } },
  ".cm-foldPlaceholder": {
    backgroundColor: "var(--action-selected)",
    border: "none",
    borderRadius: "var(--radius-item)",
    color: "var(--text-secondary)",
    padding: "0 4px",
    marginInline: "4px",
  },

  ".cm-matchingBracket, &.cm-focused .cm-matchingBracket": {
    backgroundColor: "transparent",
    boxShadow: "0 0 0 1px var(--text-secondary)",
  },
  ".cm-nonmatchingBracket, &.cm-focused .cm-nonmatchingBracket": {
    backgroundColor: "transparent",
    color: "var(--code-invalid)",
  },
  ".cm-bracket-0": { color: "var(--code-bracket-1)" },
  ".cm-bracket-1": { color: "var(--code-bracket-2)" },
  ".cm-bracket-2": { color: "var(--code-bracket-3)" },
  // The syntax colors are on an element inside
  ".cm-bracket-0 *": { color: "inherit" },
  ".cm-bracket-1 *": { color: "inherit" },
  ".cm-bracket-2 *": { color: "inherit" },
  ".cm-typeLike, .cm-typeLike *": { color: "var(--code-type)" },
  ".cm-keywordLike, .cm-keywordLike *": { color: "var(--code-keyword)" },

  ".cm-selectionMatch": { backgroundColor: "var(--code-occurrence)" },
  ".cm-occurrence": { backgroundColor: "var(--code-occurrence)" },
  ".cm-occurrence-write": { backgroundColor: "var(--code-occurrence-write)" },
  ".cm-searchMatch": { backgroundColor: "var(--code-match)" },
  ".cm-searchMatch.cm-searchMatch-selected": { backgroundColor: "var(--code-match-selected)" },
  ".cm-definitionLink, .cm-definitionLink *": {
    color: "var(--primary)",
    textDecoration: "underline",
    cursor: "pointer",
  },

  ".cm-lintRange-error": squiggle("var(--error)"),
  ".cm-lintRange-warning": squiggle("var(--warning)"),
  ".cm-lintRange-info": squiggle("var(--info)"),
  ".cm-lintRange-hint": { backgroundImage: "none", paddingBottom: "0" },
  ".cm-lintRange-active": { backgroundColor: "transparent" },
  ".cm-unusedCode": { opacity: 0.6 },
  ".cm-deprecatedCode": { textDecoration: "line-through" },
  ".cm-lintPoint::after": { display: "none" },

  ".cm-tooltip": {
    border: "none",
    borderRadius: "var(--radius-control)",
    backgroundColor: "var(--background-menu)",
    color: "var(--text-primary)",
    boxShadow: "var(--elevation-sheet), var(--elevation-float)",
    fontFamily: "var(--font-sans), sans-serif",
    fontSize: "var(--font-base)",
    lineHeight: "16px",
    maxWidth: "min(520px, calc(100vw - 16px))",
    zIndex: 1000,
  },
  ".cm-tooltip-section:not(:first-child)": { borderTop: "1px solid var(--divider)" },
  ".cm-card": { padding: "6px 8px", maxHeight: "240px", overflow: "auto" },
  ".cm-card-code": {
    fontFamily: "var(--font-mono), monospace",
    whiteSpace: "pre-wrap",
    overflowWrap: "anywhere",
  },
  ".cm-card-text": {
    marginTop: "4px",
    whiteSpace: "pre-wrap",
    overflowWrap: "anywhere",
    color: "var(--text-secondary)",
  },
  ".cm-card-count": { color: "var(--text-secondary)", marginBottom: "4px" },
  ".cm-activeParameter": { fontWeight: "var(--weight-strong)", textDecoration: "underline" },
  ".cm-diagnostic": { border: "none", margin: 0, padding: "6px 8px" },
  ".cm-diagnosticFix": {
    display: "block",
    marginTop: "4px",
    padding: 0,
    border: "none",
    background: "none",
    color: "var(--primary)",
    font: "inherit",
    cursor: "pointer",
  },

  ".cm-tooltip.cm-tooltip-autocomplete": {
    "& > ul": {
      fontFamily: "var(--font-mono), monospace",
      maxHeight: "240px",
      minWidth: "min(240px, 80vw)",
      padding: "4px",
    },
    "& > ul > li": {
      display: "flex",
      alignItems: "center",
      gap: "6px",
      minHeight: "24px",
      padding: "0 8px 0 4px",
      borderRadius: "var(--radius-item)",
    },
    "& > ul > li[aria-selected]": {
      backgroundColor: "var(--selected-focus)",
      color: "var(--text-primary)",
    },
  },
  ".cm-completionLabel": { overflow: "hidden", textOverflow: "ellipsis" },
  ".cm-completionMatchedText": { textDecoration: "none", color: "var(--primary)" },
  ".cm-completionDetail": {
    marginLeft: "auto",
    paddingLeft: "12px",
    fontStyle: "normal",
    fontFamily: "var(--font-sans), sans-serif",
    color: "var(--text-secondary)",
  },
  ".cm-tooltip.cm-completionInfo": { padding: 0, marginInline: "4px", width: "max-content" },
  ".cm-completionIcon": {
    boxSizing: "border-box",
    flexShrink: 0,
    width: "16px",
    padding: 0,
    opacity: 1,
    fontSize: "var(--font-small)",
    fontFamily: "var(--font-mono), monospace",
    textAlign: "center",
    color: "var(--text-secondary)",
    "&::after": { content: "'x'" },
  },
  ".cm-completionIcon-class::after, .cm-completionIcon-type::after, .cm-completionIcon-interface::after, .cm-completionIcon-enum::after":
    { content: "'T'", color: "var(--code-type)" },
  ".cm-completionIcon-function::after, .cm-completionIcon-method::after": {
    content: "'ƒ'",
    color: "var(--code-bracket-2)",
  },
  ".cm-completionIcon-property::after": { content: "'•'", color: "var(--code-bracket-3)" },
  ".cm-completionIcon-keyword::after": { content: "'k'", color: "var(--code-keyword)" },
  ".cm-completionIcon-snippet::after": { content: "'…'" },
  ".cm-completionIcon-namespace::after": { content: "'{}'" },
  ".cm-completionIcon-text::after": { content: "'\"'", color: "var(--code-string)" },

  ".cm-stickyScroll": {
    position: "absolute",
    zIndex: 5,
    top: 0,
    left: 0,
    right: 0,
    overflow: "hidden",
    fontFamily: "var(--font-mono), monospace",
    lineHeight: "20px",
    backgroundColor: "var(--background-default)",
    boxShadow: "0 1px 0 var(--divider), var(--elevation-raised)",
  },
  ".cm-stickyScroll-line": {
    display: "flex",
    whiteSpace: "pre",
    cursor: "pointer",
    "&:hover": { backgroundColor: "var(--action-hover)" },
  },
  ".cm-stickyScroll-number": {
    boxSizing: "border-box",
    flexShrink: 0,
    textAlign: "right",
    color: "var(--text-secondary)",
  },

  ".cm-overviewRuler": {
    position: "absolute",
    zIndex: 4,
    top: 0,
    bottom: 0,
    right: 0,
    width: "6px",
    pointerEvents: "none",
  },
  ".cm-overviewRuler > div": { position: "absolute", width: "100%", minHeight: "3px" },

  ".cm-panels": { backgroundColor: "transparent", color: "inherit", zIndex: 6 },
  ".cm-panels.cm-panels-top": { border: "none" },
  // Easier to hit with a finger. Safari on phones zooms into smaller text.
  "@media (pointer: coarse)": {
    "&": { fontSize: "var(--font-reading)" },
    ".cm-tooltip.cm-tooltip-autocomplete > ul > li": { minHeight: "40px" },
    // Without room beside the list it would lie over the items to tap
    ".cm-completionInfo-right-narrow, .cm-completionInfo-left-narrow": { visibility: "hidden" },
  },
  "@supports (-webkit-touch-callout: none)": { "&": { fontSize: "var(--font-title)" } },
  // Floats over the code like VS Code's, unless that would cover it all
  "@media (min-width: 600px)": {
    ".cm-panels-top": { position: "absolute", top: "4px", right: "20px", left: "auto" },
  },
});

/** The code area. Its colors are variables of the app's theme and the syntax colors above. */
export function scriptEditorTheme({ isDark }: { isDark: boolean }): Extension {
  return [
    layout,
    EditorView.theme(
      {
        "&": {
          ...(isDark ? DARK : LIGHT),
          "--code-match": isDark ? "rgb(234 146 0 / 0.33)" : "rgb(234 146 0 / 0.33)",
          "--code-match-selected": isDark ? "rgb(255 122 41 / 0.6)" : "rgb(255 122 41 / 0.6)",
          "--code-occurrence": isDark ? "rgb(255 255 255 / 0.13)" : "rgb(0 0 0 / 0.1)",
          "--code-occurrence-write": isDark ? "rgb(56 189 248 / 0.25)" : "rgb(2 113 170 / 0.2)",
          "--code-selection": isDark ? "rgb(83 124 190 / 0.45)" : "#add6ff",
        },
      },
      { dark: isDark },
    ),
    syntaxHighlighting(highlightStyle),
  ];
}

/** Code outside the text itself, e.g. in a tooltip, in the colors of the editor around it. */
export function appendCode(parent: Node, code: string): void {
  const doc = parent.ownerDocument!;
  highlightCode(
    code,
    typescriptLanguage.parser.parse(code),
    highlightStyle,
    (text, style) => {
      if (style === "") {
        parent.appendChild(doc.createTextNode(text));
      } else {
        const span = doc.createElement("span");
        span.className = PRIMITIVES.has(text) ? "cm-keywordLike" : style;
        span.textContent = text;
        parent.appendChild(span);
      }
    },
    () => {
      parent.appendChild(doc.createTextNode("\n"));
    },
  );
}
