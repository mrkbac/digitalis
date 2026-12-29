// SPDX-License-Identifier: MPL-2.0

import * as _ from "lodash-es";
import ts from "typescript/lib/typescript";

import { filterMap } from "@digitalis/den/collection";
import { getUserScriptProjectConfig } from "@digitalis/suite-base/players/UserScriptPlayer/transformerWorker/typescript/projectConfig";
import { baseCompilerOptions } from "@digitalis/suite-base/players/UserScriptPlayer/transformerWorker/utils";

import type {
  CompletionItem,
  LanguageDiagnostic,
  Location,
  OutlineSymbol,
  ScriptLanguageService,
  SymbolKind,
  TextEdit,
  TextRange,
} from "./types";

const FORMAT: ts.FormatCodeSettings = {
  ...ts.getDefaultFormatCodeSettings("\n"),
  indentSize: 2,
  tabSize: 2,
  convertTabsToSpaces: true,
  semicolons: ts.SemicolonPreference.Insert,
};

const PREFERENCES: ts.UserPreferences = {
  includeCompletionsForModuleExports: true,
  includeCompletionsWithInsertText: true,
  includeCompletionsWithSnippetText: true,
  includeAutomaticOptionalChainCompletions: true,
  includeCompletionsWithObjectLiteralMethodSnippets: false,
  includePackageJsonAutoImports: "off",
  importModuleSpecifierPreference: "shortest",
  importModuleSpecifierEnding: "minimal",
  providePrefixAndSuffixTextForRename: true,
  quotePreference: "double",
};

const KINDS: Partial<Record<ts.ScriptElementKind, SymbolKind>> = {
  [ts.ScriptElementKind.keyword]: "keyword",
  [ts.ScriptElementKind.primitiveType]: "keyword",
  [ts.ScriptElementKind.moduleElement]: "namespace",
  [ts.ScriptElementKind.externalModuleName]: "namespace",
  [ts.ScriptElementKind.scriptElement]: "namespace",
  [ts.ScriptElementKind.directory]: "namespace",
  [ts.ScriptElementKind.classElement]: "class",
  [ts.ScriptElementKind.localClassElement]: "class",
  [ts.ScriptElementKind.interfaceElement]: "interface",
  [ts.ScriptElementKind.typeElement]: "type",
  [ts.ScriptElementKind.typeParameterElement]: "type",
  [ts.ScriptElementKind.enumElement]: "enum",
  [ts.ScriptElementKind.enumMemberElement]: "constant",
  [ts.ScriptElementKind.constElement]: "constant",
  [ts.ScriptElementKind.functionElement]: "function",
  [ts.ScriptElementKind.localFunctionElement]: "function",
  [ts.ScriptElementKind.memberFunctionElement]: "method",
  [ts.ScriptElementKind.constructorImplementationElement]: "method",
  [ts.ScriptElementKind.callSignatureElement]: "method",
  [ts.ScriptElementKind.memberVariableElement]: "property",
  [ts.ScriptElementKind.memberGetAccessorElement]: "property",
  [ts.ScriptElementKind.memberSetAccessorElement]: "property",
  [ts.ScriptElementKind.string]: "text",
};

const SEVERITIES = {
  [ts.DiagnosticCategory.Error]: "error",
  [ts.DiagnosticCategory.Warning]: "warning",
  [ts.DiagnosticCategory.Message]: "info",
  [ts.DiagnosticCategory.Suggestion]: "hint",
} as const;

/** Where the engine keeps a file of the user script project. */
function projectPath(filePath: string): string {
  return filePath.startsWith("/") ? filePath : `/node_modules/${filePath}`;
}

const kindOf = (kind: ts.ScriptElementKind): SymbolKind => KINDS[kind] ?? "variable";
const toRange = ({ start, length }: ts.TextSpan): TextRange => ({
  from: start,
  to: start + length,
});
const toEdit = ({ span, newText }: ts.TextChange): TextEdit => ({
  ...toRange(span),
  insert: newText,
});

function documentationOf(
  documentation: ts.SymbolDisplayPart[] | undefined,
  tags: ts.JSDocTagInfo[] | undefined,
): string {
  const lines = (tags ?? []).map(({ name, text }) =>
    `@${name} ${ts.displayPartsToString(text)}`.trimEnd(),
  );
  return [ts.displayPartsToString(documentation), ...lines]
    .filter((part) => part !== "")
    .join("\n");
}

/** The TypeScript compiler as the editor's engine, with the files and options scripts run with. */
export function createTypescriptLanguage(): ScriptLanguageService {
  const files = new Map<string, { text: string; version: number }>();
  let projectVersion = 0;

  const setFile = (path: string, text: string) => {
    const file = files.get(path);
    if (file?.text !== text) {
      files.set(path, { text, version: (file?.version ?? 0) + 1 });
      projectVersion++;
    }
  };

  const { declarations, rosLib, utilityFiles } = getUserScriptProjectConfig();
  for (const { filePath, sourceCode } of [...declarations, rosLib, ...utilityFiles]) {
    setFile(projectPath(filePath), sourceCode);
  }
  const libPath = projectPath(getUserScriptProjectConfig().defaultLibFileName);

  const service = ts.createLanguageService({
    getCompilationSettings: () => ({ ...baseCompilerOptions, allowNonTsExtensions: true }),
    getCurrentDirectory: () => "/",
    getDefaultLibFileName: () => libPath,
    getNewLine: () => "\n",
    getProjectVersion: () => String(projectVersion),
    getScriptFileNames: () => [...files.keys()],
    getScriptVersion: (path) => String(files.get(path)?.version ?? 0),
    getScriptSnapshot: (path) => {
      const file = files.get(path);
      return file && ts.ScriptSnapshot.fromString(file.text);
    },
    fileExists: (path) => files.has(path),
    readFile: (path) => files.get(path)?.text,
    useCaseSensitiveFileNames: () => true,
  });

  const toLocation = ({
    fileName,
    textSpan,
  }: {
    fileName: string;
    textSpan: ts.TextSpan;
  }): Location => {
    const text = files.get(fileName)?.text ?? "";
    const lineStart = text.lastIndexOf("\n", textSpan.start - 1) + 1;
    const lineEnd = text.indexOf("\n", textSpan.start);
    return {
      ...toRange(textSpan),
      path: fileName,
      line: text.slice(0, textSpan.start).split("\n").length,
      lineText: text.slice(lineStart, lineEnd === -1 ? undefined : lineEnd).trim(),
    };
  };

  /** The edits of one file; undefined if others, which are libraries, would change too. */
  const editsOf = (path: string, changes: readonly ts.FileTextChanges[]): TextEdit[] | undefined =>
    changes.every(({ fileName }) => fileName === path)
      ? changes.flatMap(({ textChanges }) => textChanges.map(toEdit))
      : undefined;

  const diagnosticsOf = (path: string) => [
    ...service.getSyntacticDiagnostics(path),
    ...service.getSemanticDiagnostics(path),
    ...service.getSuggestionDiagnostics(path),
  ];

  /** What the ids of the last completions stand for. */
  let offered:
    | { path: string; position: number; entries: ts.CompletionEntry[]; firstId: number }
    | undefined;

  return {
    setFile,
    removeFile: (path) => {
      if (files.delete(path)) {
        projectVersion++;
      }
    },
    getFile: (path) => files.get(path)?.text,

    diagnostics: (path) =>
      diagnosticsOf(path).map((diagnostic): LanguageDiagnostic => {
        const { start = 0, length = 0 } = diagnostic;
        return {
          ...toRange({ start, length }),
          severity: SEVERITIES[diagnostic.category],
          message: ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n"),
          code: diagnostic.code,
          tag:
            diagnostic.reportsUnnecessary != undefined
              ? "unused"
              : diagnostic.reportsDeprecated != undefined
                ? "deprecated"
                : undefined,
        };
      }),

    completions: (path, position) => {
      const entries = service.getCompletionsAtPosition(path, position, PREFERENCES)?.entries ?? [];
      const firstId = offered ? offered.firstId + offered.entries.length : 0;
      offered = { path, position, entries, firstId };
      return entries.map((entry, index): CompletionItem => ({
        id: firstId + index,
        label: entry.name,
        kind: kindOf(entry.kind),
        insert: entry.insertText,
        isSnippet: entry.isSnippet,
        range: entry.replacementSpan && toRange(entry.replacementSpan),
        sortText: entry.sortText,
        importFrom:
          entry.hasAction === true ? ts.displayPartsToString(entry.sourceDisplay) : undefined,
        isDeprecated: entry.kindModifiers?.split(",").includes("deprecated"),
      }));
    },
    completionDetails: (id) => {
      const entry = offered?.entries[id - offered.firstId];
      if (!offered || !entry) {
        return undefined;
      }
      const { path, position } = offered;
      const details = service.getCompletionEntryDetails(
        path,
        position,
        entry.name,
        FORMAT,
        entry.source,
        PREFERENCES,
        entry.data,
      );
      return (
        details && {
          signature: ts.displayPartsToString(details.displayParts),
          documentation: documentationOf(details.documentation, details.tags),
          edits:
            entry.hasAction === true
              ? (details.codeActions ?? []).flatMap(({ changes }) => editsOf(path, changes) ?? [])
              : [],
        }
      );
    },

    hover: (path, position) => {
      const info = service.getQuickInfoAtPosition(path, position);
      return (
        info && {
          ...toRange(info.textSpan),
          signature: ts.displayPartsToString(info.displayParts),
          documentation: documentationOf(info.documentation, info.tags),
        }
      );
    },

    signatureHelp: (path, position) => {
      const help = service.getSignatureHelpItems(path, position, undefined);
      return (
        help && {
          activeSignature: help.selectedItemIndex,
          activeParameter: help.argumentIndex,
          signatures: help.items.map((item) => {
            let label = ts.displayPartsToString(item.prefixDisplayParts);
            const parameters = item.parameters.map((parameter, index) => {
              if (index > 0) {
                label += ts.displayPartsToString(item.separatorDisplayParts);
              }
              const from = label.length;
              label += ts.displayPartsToString(parameter.displayParts);
              return {
                from,
                to: label.length,
                documentation: ts.displayPartsToString(parameter.documentation),
              };
            });
            label += ts.displayPartsToString(item.suffixDisplayParts);
            return {
              label,
              parameters,
              documentation: ts.displayPartsToString(item.documentation),
            };
          }),
        }
      );
    },

    highlights: (path, position) =>
      (service.getDocumentHighlights(path, position, [path]) ?? []).flatMap(({ highlightSpans }) =>
        highlightSpans.map(({ textSpan, kind }) => ({
          ...toRange(textSpan),
          isWrite: kind === ts.HighlightSpanKind.writtenReference,
        })),
      ),
    definitions: (path, position) =>
      (service.getDefinitionAtPosition(path, position) ?? []).map(toLocation),
    references: (path, position) =>
      (service.getReferencesAtPosition(path, position) ?? []).map(toLocation),

    outline: (path) => {
      const symbols: OutlineSymbol[] = [];
      const visit = (item: ts.NavigationTree, depth: number) => {
        const span = item.nameSpan ?? item.spans[0];
        if (span) {
          symbols.push({ ...toRange(span), name: item.text, kind: kindOf(item.kind), depth });
        }
        visitAll(item.childItems ?? [], depth + 1);
      };
      // TypeScript sorts them by name
      const visitAll = (items: ts.NavigationTree[], depth: number) => {
        for (const item of _.sortBy(items, ({ spans }) => spans[0]?.start)) {
          // Imports are not the script's own
          if (item.kind !== ts.ScriptElementKind.alias) {
            visit(item, depth);
          }
        }
      };
      // The root is the file itself
      visitAll(service.getNavigationTree(path).childItems ?? [], 0);
      return symbols;
    },

    renameTarget: (path, position) => {
      const info = service.getRenameInfo(path, position, PREFERENCES);
      if (!info.canRename || info.fileToRename != undefined) {
        return undefined;
      }
      // Renaming what a library declares would only rename it here
      const locations = service.findRenameLocations(path, position, false, false, PREFERENCES);
      return locations?.every(({ fileName }) => fileName === path) === true
        ? { ...toRange(info.triggerSpan), name: info.displayName }
        : undefined;
    },
    rename: (path, position, newName) =>
      (service.findRenameLocations(path, position, false, false, PREFERENCES) ?? [])
        .filter(({ fileName }) => fileName === path)
        .map(({ textSpan, prefixText = "", suffixText = "" }) => ({
          ...toRange(textSpan),
          insert: prefixText + newName + suffixText,
        })),

    format: (path, range) =>
      (range
        ? service.getFormattingEditsForRange(path, range.from, range.to, FORMAT)
        : service.getFormattingEditsForDocument(path, FORMAT)
      ).map(toEdit),

    codeActions: (path, range) => {
      const found = diagnosticsOf(path).filter(
        ({ start = 0, length = 0 }) => start <= range.to && start + length >= range.from,
      );
      const actions = found.flatMap(({ start = 0, length = 0, code }) =>
        filterMap(
          service.getCodeFixesAtPosition(path, start, start + length, [code], FORMAT, PREFERENCES),
          ({ description, changes }) => {
            const edits = editsOf(path, changes);
            return edits && { title: description, edits };
          },
        ),
      );
      return [...new Map(actions.map((action) => [action.title, action])).values()];
    },
    organizeImports: (path) =>
      editsOf(
        path,
        service.organizeImports({ type: "file", fileName: path }, FORMAT, PREFERENCES),
      ) ?? [],
  };
}
