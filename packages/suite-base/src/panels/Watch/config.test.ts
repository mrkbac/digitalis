// SPDX-License-Identifier: MPL-2.0

import { DEFAULT_CONFIG, migrateConfig, parsePastedPaths } from "./config";
import { settingsReducer } from "./settings";

describe("migrateConfig", () => {
  it("returns the default for missing or invalid configs", () => {
    expect(migrateConfig(undefined)).toEqual(DEFAULT_CONFIG);
    expect(migrateConfig({ rows: "nope", sparklines: 3 })).toEqual(DEFAULT_CONFIG);
  });

  it("keeps valid rows and drops invalid fields", () => {
    const config = migrateConfig({
      sparklines: false,
      rows: [
        { id: "a", path: "/a.x", label: "X", precision: 2, unit: "m" },
        { id: "b", path: "/b", label: "", precision: -1, unit: 5 },
        { id: "c" },
        42,
        null,
      ],
    });
    expect(config).toEqual({
      sparklines: false,
      flashChanges: true,
      showAge: true,
      staleAfterSec: 2,
      rows: [
        {
          id: "a",
          path: "/a.x",
          label: "X",
          precision: 2,
          unit: "m",
          staleAfterSec: undefined,
        },
        {
          id: "b",
          path: "/b",
          label: undefined,
          precision: undefined,
          unit: undefined,
          staleAfterSec: undefined,
        },
      ],
    });
  });

  it("accepts plain path strings and repairs missing or duplicate ids", () => {
    const { rows } = migrateConfig({
      rows: ["/a.x", { id: "x", path: "/b" }, { id: "x", path: "/c" }],
    });
    expect(rows.map((row) => row.path)).toEqual(["/a.x", "/b", "/c"]);
    expect(new Set(rows.map((row) => row.id)).size).toBe(3);
    expect(rows[1]!.id).toBe("x");
  });

  it("gives rows without an id the same id on every read, so settings edits find them", () => {
    // Row 2 without an id finds its slot taken (row 0 deleted after the ids were saved)
    const raw = { rows: [{ id: "row-1", path: "/a" }, { path: "/b" }, { path: "/c" }] };
    const ids = migrateConfig(raw).rows.map((row) => row.id);
    expect(new Set(ids).size).toBe(3);
    expect(migrateConfig(raw).rows.map((row) => row.id)).toEqual(ids);
    const renamed = settingsReducer(migrateConfig(raw), {
      action: "update",
      payload: { path: ["rows", ids[2]!, "label"], input: "string", value: "C" },
    });
    expect(renamed.rows[2]!.label).toBe("C");
  });

  it("keeps only positive stale thresholds", () => {
    const config = migrateConfig({
      staleAfterSec: 5,
      rows: [
        { path: "/a", staleAfterSec: 0.5 },
        { path: "/b", staleAfterSec: 0 },
      ],
    });
    expect(config.staleAfterSec).toBe(5);
    expect(config.rows.map((row) => row.staleAfterSec)).toEqual([0.5, undefined]);
    expect(migrateConfig({ staleAfterSec: -1 }).staleAfterSec).toBe(2);
  });

  it("clamps precision", () => {
    expect(migrateConfig({ rows: [{ path: "/a", precision: 99 }] }).rows[0]!.precision).toBe(15);
  });
});

describe("parsePastedPaths", () => {
  it("splits lines and skips blanks", () => {
    expect(parsePastedPaths(" /a.x \r\n\n/b.y\n")).toEqual(["/a.x", "/b.y"]);
  });
});
