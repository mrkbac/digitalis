// SPDX-License-Identifier: MPL-2.0

import type { TextEdit } from "./types";
import { createTypescriptLanguage } from "./typescriptLanguage";

const PATH = "/studio_script/script-1.ts";
const language = createTypescriptLanguage();

/** Sets the script to the text without its "¦", and returns the position the "¦" had. */
function open(marked: string): number {
  const position = marked.indexOf("¦");
  language.setFile(PATH, marked.replace("¦", ""));
  return position;
}

function applyEdits(edits: TextEdit[]): string {
  let text = language.getFile(PATH)!;
  for (const { from, to, insert } of [...edits].sort((a, b) => b.from - a.from)) {
    text = text.slice(0, from) + insert + text.slice(to);
  }
  return text;
}

describe("createTypescriptLanguage", () => {
  it("finds no problem in a script that uses the utilities, the schemas and the log function", () => {
    open(`import { Input } from "./types";
import { convertToRangeView } from "./pointClouds";
import { Pose } from "@foxglove/schemas";
export default function script(event: Input<never>): Pose | undefined {
  log(event.topic, convertToRangeView([], 1, true).length);
  return undefined;
}
`);
    expect(language.diagnostics(PATH)).toEqual([]);
  });

  it("reports type errors, as strict as the script's compile step, and unused names", () => {
    open(`import { Time } from "./types";
const count: number = "one";
export function first(list: number[] | undefined) {
  return list[0] + count;
}
`);
    const found = language.diagnostics(PATH);
    expect(found).toContainEqual(
      expect.objectContaining({ severity: "error", code: 2322, from: 38, to: 43 }),
    );
    expect(found).toContainEqual(expect.objectContaining({ severity: "error", code: 18048 }));
    expect(found).toContainEqual(expect.objectContaining({ severity: "hint", tag: "unused" }));
  });

  it("completes the members of a value and describes them", () => {
    const position = open(`const point = {\n  /** To the right */\n  x: 1,\n  y: 2,\n};\npoint.¦`);
    const items = language.completions(PATH, position);
    expect(items.map(({ label, kind }) => [label, kind])).toEqual([
      ["x", "property"],
      ["y", "property"],
    ]);
    expect(language.completionDetails(items[0]!.id)).toEqual({
      signature: "(property) x: number",
      documentation: "To the right",
      edits: [],
    });
  });

  it("imports a completed name", () => {
    const position = open(`export const pose: LocationFi¦`);
    const item = language
      .completions(PATH, position)
      .find(({ label, importFrom }) => label === "LocationFix" && importFrom != undefined)!;
    expect(item.importFrom).toBe("@foxglove/schemas");
    expect(applyEdits(language.completionDetails(item.id)!.edits)).toContain(
      `import { LocationFix } from "@foxglove/schemas";`,
    );
  });

  it("completes topic names once their types are known", () => {
    language.setFile(
      "/studio_script/generatedTypes.ts",
      `export type MessageTypeByTopic = { "/odom": { speed: number } };
export type MessageTypeBySchemaName = {};`,
    );
    const position = open(`import { Input } from "./types";\ntype Event = Input<"¦">;`);
    expect(language.completions(PATH, position).map(({ label }) => label)).toEqual(["/odom"]);
    language.removeFile("/studio_script/generatedTypes.ts");
  });

  it("describes a name and the call being typed", () => {
    const source = `/** Adds. */\nfunction add(first: number, second: number) { return first + second; }\n`;
    const position = open(`${source}a¦dd(1, 2);`);
    expect(language.hover(PATH, position)).toEqual({
      from: position - 1,
      to: position + 2,
      signature: "function add(first: number, second: number): number",
      documentation: "Adds.",
    });
    const help = language.signatureHelp(PATH, open(`${source}add(1, ¦);`))!;
    expect(help.activeParameter).toBe(1);
    const [signature] = help.signatures;
    const active = signature!.parameters[1]!;
    expect(signature!.label.slice(active.from, active.to)).toBe("second: number");
  });

  it("finds definitions in the script and in libraries, and references", () => {
    const position = open(
      `import { Time } from "./types";\nconst now: Ti¦me = { sec: 1, nsec: 0 };`,
    );
    expect(language.definitions(PATH, position)[0]).toEqual(
      expect.objectContaining({
        path: "/studio_script/types.ts",
        lineText: "export type Time = {",
      }),
    );
    expect(language.references(PATH, position).filter(({ path }) => path === PATH)).toHaveLength(2);
    expect(language.highlights(PATH, position)).toHaveLength(2);
  });

  it("renames in the script but not what a library declares", () => {
    const position = open(`const va¦lue = 1;\nexport const box = { value };`);
    expect(language.renameTarget(PATH, position)).toEqual({ from: 6, to: 11, name: "value" });
    expect(applyEdits(language.rename(PATH, position, "total"))).toBe(
      `const total = 1;\nexport const box = { value: total };`,
    );
    expect(language.renameTarget(PATH, open(`Math.ro¦und(1);`))).toBeUndefined();
  });

  it("formats with two spaces, whole or in part", () => {
    open(`function a(){\nreturn 1\n}\nfunction b(){\nreturn 2\n}\n`);
    expect(applyEdits(language.format(PATH))).toBe(
      `function a() {\n  return 1;\n}\nfunction b() {\n  return 2;\n}\n`,
    );
    expect(applyEdits(language.format(PATH, { from: 0, to: 20 }))).toContain(
      `function b(){\nreturn 2\n}`,
    );
  });

  it("offers fixes for the problems at a place", () => {
    const position = open(`const value = 1;\nconsole.log(val¦eu);`);
    const actions = language.codeActions(PATH, { from: position, to: position });
    const fix = actions.find(({ title }) => title.includes("'value'"))!;
    expect(applyEdits(fix.edits)).toContain("console.log(value);");
  });

  it("removes unused imports when it organizes them", () => {
    open(`import { Time, Input } from "./types";\nexport type T = Time;\n`);
    expect(applyEdits(language.organizeImports(PATH))).toBe(
      `import { Time } from "./types";\nexport type T = Time;\n`,
    );
  });

  it("lists the script's symbols without its imports", () => {
    open(`import { Time } from "./types";\ninterface Out { a: Time }\nfunction run() {}`);
    expect(language.outline(PATH).map(({ name, kind, depth }) => [name, kind, depth])).toEqual([
      ["Out", "interface", 0],
      ["a", "property", 1],
      ["run", "function", 0],
    ]);
  });
});
