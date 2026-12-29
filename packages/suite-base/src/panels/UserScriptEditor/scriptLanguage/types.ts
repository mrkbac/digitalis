// SPDX-License-Identifier: MPL-2.0

/**
 * What the script editor asks a type checker. The editor knows only these types, so the engine
 * behind them can be replaced. Positions are offsets into a file, as in CodeMirror.
 */

export type TextRange = { from: number; to: number };
export type TextEdit = TextRange & { insert: string };

/** A place in a file, with the text of its line for lists. */
export type Location = TextRange & { path: string; line: number; lineText: string };

export type SymbolKind =
  | "class"
  | "constant"
  | "enum"
  | "function"
  | "interface"
  | "keyword"
  | "method"
  | "namespace"
  | "property"
  | "text"
  | "type"
  | "variable";

export type LanguageDiagnostic = TextRange & {
  severity: "error" | "warning" | "info" | "hint";
  message: string;
  code: number;
  tag?: "unused" | "deprecated";
};

export type CompletionItem = {
  label: string;
  kind: SymbolKind;
  /** Replaces `range`, or the typed word. A `${}` marks a place to fill in when it is a snippet. */
  insert?: string;
  isSnippet?: boolean;
  range?: TextRange;
  /** Orders items that match the typed text equally well. */
  sortText: string;
  /** The module that accepting the item imports from. */
  importFrom?: string;
  isDeprecated?: boolean;
  /** Names the item in `completionDetails`. */
  id: number;
};

export type CompletionDetails = {
  signature: string;
  documentation: string;
  /** Applied besides the completion itself, e.g. an import. */
  edits: TextEdit[];
};

export type HoverInfo = TextRange & { signature: string; documentation: string };

export type SignatureHelp = {
  signatures: {
    label: string;
    documentation: string;
    /** Where each parameter is in the label. */
    parameters: (TextRange & { documentation: string })[];
  }[];
  activeSignature: number;
  activeParameter: number;
};

export type Highlight = TextRange & { isWrite: boolean };

export type OutlineSymbol = TextRange & { name: string; kind: SymbolKind; depth: number };

export type CodeAction = { title: string; edits: TextEdit[] };

export type RenameTarget = TextRange & { name: string };

/** The files the engine sees. Setting a file again with the same text does nothing. */
export type ScriptLanguageService = {
  setFile: (path: string, text: string) => void;
  removeFile: (path: string) => void;
  /** Undefined for a file the engine doesn't have. */
  getFile: (path: string) => string | undefined;

  diagnostics: (path: string) => LanguageDiagnostic[];
  completions: (path: string, position: number) => CompletionItem[];
  completionDetails: (id: number) => CompletionDetails | undefined;
  hover: (path: string, position: number) => HoverInfo | undefined;
  signatureHelp: (path: string, position: number) => SignatureHelp | undefined;
  highlights: (path: string, position: number) => Highlight[];
  definitions: (path: string, position: number) => Location[];
  references: (path: string, position: number) => Location[];
  outline: (path: string) => OutlineSymbol[];
  /** Undefined where nothing can be renamed. */
  renameTarget: (path: string, position: number) => RenameTarget | undefined;
  /** Edits of this file only: the others are libraries. */
  rename: (path: string, position: number, newName: string) => TextEdit[];
  /** Formats the whole file, or only the range. */
  format: (path: string, range?: TextRange) => TextEdit[];
  codeActions: (path: string, range: TextRange) => CodeAction[];
  organizeImports: (path: string) => TextEdit[];
};

type Remote<T> = {
  [K in keyof T]: T[K] extends (...args: infer Args) => infer Result
    ? (...args: Args) => Promise<Result>
    : never;
};

/** The same service in a worker. Calls run in the order they are made. */
export type ScriptLanguage = Remote<ScriptLanguageService>;
