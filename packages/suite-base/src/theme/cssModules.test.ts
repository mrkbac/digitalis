// SPDX-License-Identifier: MPL-2.0

import fs from "node:fs";
import path from "node:path";

const packagesDir = path.resolve(import.meta.dirname, "../../..");

function filesIn(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      return entry.name === "node_modules" ? [] : filesIn(file);
    }
    return [file];
  });
}

const files = ["suite-base", "suite-web", "theme"].flatMap((name) =>
  filesIn(path.join(packagesDir, name, "src")),
);

function resolveModule(importer: string, specifier: string): string {
  return specifier.startsWith(".")
    ? path.resolve(path.dirname(importer), specifier)
    : specifier.replace(/^@digitalis\/([\w-]+)\/(?:src\/)?/, `${packagesDir}/$1/src/`);
}

/** The classes a CSS Module defines, without the `:global(…)` ones. */
function classesOf(file: string): Set<string> {
  const css = fs
    .readFileSync(file, "utf8")
    .replace(/\/\*.*?\*\//gs, "")
    .replace(/:global\((?:[^()]|\([^)]*\))*\)/g, "")
    .replace(/@import[^;]+;|url\([^)]*\)/g, "");
  return new Set([...css.matchAll(/\.(-?[_a-zA-Z][\w-]*)/g)].map(([, name]) => name!));
}

/** Per CSS Module, the classes used; `undefined` if the whole object is passed on. */
function usedClasses(): { used: Map<string, Set<string> | undefined>; missing: string[] } {
  const used = new Map<string, Set<string> | undefined>();
  const missing: string[] = [];
  for (const file of files.filter((name) => /\.tsx?$/.test(name))) {
    const source = fs.readFileSync(file, "utf8");
    for (const [, name, specifier] of source.matchAll(
      /import (\w+) from "([^"]+\.module\.css)"/g,
    )) {
      const cssFile = resolveModule(file, specifier!);
      const defined = classesOf(cssFile);
      const names = used.has(cssFile) ? used.get(cssFile) : new Set<string>();
      const code = source.replace(/^import [^;]+;/gm, "");
      for (const [, property] of code.matchAll(new RegExp(`(?<![\\w.])${name}\\.(\\w+)`, "g"))) {
        names?.add(property!);
        if (!defined.has(property!)) {
          missing.push(`${path.relative(packagesDir, file)}: ${name}.${property}`);
        }
      }
      const isPassedOn = new RegExp(`(?<![\\w.])${name}(?![\\w.])`).test(code);
      used.set(cssFile, isPassedOn ? undefined : names);
    }
  }
  return { used, missing };
}

describe("Styles", () => {
  const { used, missing } = usedClasses();

  it("defines every class the components use", () => {
    expect(missing).toEqual([]);
  });

  it("has no classes that nothing uses", () => {
    const unused = files
      .filter((file) => file.endsWith(".module.css"))
      .flatMap((file) => {
        const names = used.has(file) ? used.get(file) : new Set<string>();
        return names == undefined
          ? []
          : [...classesOf(file)]
              .filter((name) => !names.has(name))
              .map((name) => `${path.relative(packagesDir, file)}: .${name}`);
      });
    expect(unused).toEqual([]);
  });

  it("draws only classes of our components that exist", () => {
    const classNames = (source: string) => [...source.matchAll(/(?<![\w-])ui-[\w-]+/g)];
    const scripts = files
      .filter((file) => /(?<!\.test)\.tsx?$/.test(file))
      .map((file) => fs.readFileSync(file, "utf8"))
      .join("\n");
    const names = new Set(classNames(scripts).map(([name]) => name));
    // `ui-Button-${size}` stands for all that start like it
    const prefixes = [...names].filter((name) => name.endsWith("-"));
    const unknown = files
      .filter((file) => file.endsWith(".css"))
      .flatMap((file) =>
        [...fs.readFileSync(file, "utf8").matchAll(/\.(ui-[\w-]+)/g)]
          .map(([, name]) => name!)
          .filter((name) => !names.has(name) && !prefixes.some((start) => name.startsWith(start)))
          .map((name) => `${path.relative(packagesDir, file)}: .${name}`),
      );
    expect([...new Set(unknown)]).toEqual([]);
  });

  it("appends nothing to a variable, such as two digits for its opacity", () => {
    const wrong = files
      .filter((file) => file.endsWith(".css"))
      .flatMap((file) =>
        [...fs.readFileSync(file, "utf8").matchAll(/var\([^()]*\)[\w#]+/g)].map(
          ([text]) => `${path.relative(packagesDir, file)}: ${text}`,
        ),
      );
    expect(wrong).toEqual([]);
  });

  it("uses only variables that the theme or a component sets", () => {
    const styles = files.filter((file) => file.endsWith(".css"));
    const css = styles.map((file) => fs.readFileSync(file, "utf8")).join("\n");
    const scripts = files
      .filter((file) => /\.tsx?$/.test(file))
      .map((file) => fs.readFileSync(file, "utf8"))
      .join("\n");
    const set = new Set([
      ...[...css.matchAll(/(--[\w-]+)\s*:/g)].map(([, name]) => name!),
      ...[...scripts.matchAll(/["'](--[\w-]+)["']/g)].map(([, name]) => name!),
      // Set by Base UI on its popups and panels
      "--anchor-width",
      "--available-height",
      "--available-width",
      "--transform-origin",
      "--collapsible-panel-height",
      "--accordion-panel-height",
    ]);
    // A variable with a fallback value may be unset
    const unset = [...css.matchAll(/var\((--[\w-]+)\)/g)]
      .map(([, name]) => name!)
      .filter((name) => !set.has(name));
    expect([...new Set(unset)]).toEqual([]);
  });
});
