// SPDX-License-Identifier: MPL-2.0

import ts from "typescript/lib/typescript";

/**
 * The agent's run_analysis code, TypeScript or JavaScript, as JavaScript the sandbox runs with
 * `new Function`. Types are stripped, not checked: the model leaves process()'s parameters
 * untyped, so a typecheck would see `any` and catch nothing.
 */
export function transpileAnalysis(code: string): { js: string } | { error: string } {
  const source = ts.createSourceFile("analysis.ts", code, ts.ScriptTarget.ES2022, true);
  const line = (pos: number) => source.getLineAndCharacterOfPosition(pos).line + 1;
  const moduleSyntax = source.statements.find(
    (statement) =>
      ts.isImportDeclaration(statement) ||
      ts.isImportEqualsDeclaration(statement) ||
      ts.isExportDeclaration(statement) ||
      ts.isExportAssignment(statement) ||
      (ts.canHaveModifiers(statement) &&
        ts.getModifiers(statement)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword) === true),
  );
  if (moduleSyntax) {
    return {
      error: `line ${line(moduleSyntax.getStart())}: no imports or exports. Write top-level function process(value, path, t) and function finish().`,
    };
  }
  const { outputText, diagnostics = [] } = ts.transpileModule(code, {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
    reportDiagnostics: true,
  });
  if (diagnostics.length > 0) {
    const lines = diagnostics.map(
      (d) =>
        `line ${d.start == undefined ? "?" : line(d.start)}: ${ts.flattenDiagnosticMessageText(d.messageText, "\n")}`,
    );
    return { error: `Syntax error:\n${lines.join("\n")}` };
  }
  return { js: outputText };
}
