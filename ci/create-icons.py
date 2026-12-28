# /// script
# requires-python = ">=3.12"
# dependencies = ["picosvg==0.22.3", "skia-pathops==0.9.2"]
# ///
# SPDX-License-Identifier: MPL-2.0
"""Write packages/theme/src/iconPaths.ts: every icon that icons.tsx imports, as one filled path.

Lucide draws its icons with strokes. The browser shapes a stroke again each time it paints it, and
an icon is painted again whenever something changes near it, such as a value during playback. That
made playback several times slower than with filled icons, so the strokes become outlines here.

Add the name of a Lucide icon to the import in icons.tsx, with `Filled` behind it to fill its inside
too, then run:

    uv run ci/create-icons.py
"""

import json
import math
import re
import subprocess
from pathlib import Path

import pathops
from picosvg.svg import SVG

THEME = Path(__file__).parent.parent / "packages/theme"
STROKE_WIDTH = 1.75
# Skia flattens curves relative to the size it is given, so it gets the icons enlarged
SCALE = 32
# Marks an icon whose inside is filled too, such as PlayFilled
FILLED = "Filled"

# How far, in units of the 24 px icon, an arc may be off the curves it replaces
TOLERANCE = 0.02

type Point = tuple[float, float]
type Curve = tuple[Point, Point]

DUMP = """
import * as icons from "lucide-react";
import { createRequire } from "node:module";
const require = createRequire(process.cwd() + "/../suite-base/package.json");
const { createElement } = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const names = JSON.parse(process.argv[1]);
console.log(JSON.stringify(names.map((name) => renderToStaticMarkup(createElement(icons[name])))));
"""


def filled_path(svg: str, is_filled: bool) -> pathops.Path:
    union = pathops.Path()
    for shape in SVG.fromstring(svg).shapes():
        outline = pathops.Path()
        pen = outline.getPen()
        for command, args in shape.as_path().explicit_lines().expand_shorthand().absolute().arcs_to_cubics():
            points = [(x * SCALE, y * SCALE) for x, y in zip(args[::2], args[1::2])]
            match command:
                case "M":
                    # A path that is not closed ends where the next one starts
                    pen.moveTo(*points)
                case "L":
                    pen.lineTo(*points)
                case "Q":
                    pen.qCurveTo(*points)
                case "C":
                    pen.curveTo(*points)
                case "Z":
                    pen.closePath()
                case _:
                    raise ValueError(f"unexpected path command {command}")
        if is_filled or shape.fill == "currentColor":
            union.addPath(outline)
        outline.stroke(
            STROKE_WIDTH * SCALE, pathops.LineCap.ROUND_CAP, pathops.LineJoin.ROUND_JOIN, 4
        )
        outline.convertConicsToQuads()
        union.addPath(outline)
    union.simplify(fix_winding=True, keep_starting_points=False)
    return union


def number(hundredths: int) -> str:
    text = f"{hundredths / 100:.2f}".rstrip("0").rstrip(".")
    return re.sub(r"^(-?)0\.", r"\1.", text) or "0"


def circle_through(a: Point, b: Point, c: Point) -> tuple[Point, float] | None:
    d = 2 * (a[0] * (b[1] - c[1]) + b[0] * (c[1] - a[1]) + c[0] * (a[1] - b[1]))
    if abs(d) < 1e-6:
        return None
    sa, sb, sc = (p[0] ** 2 + p[1] ** 2 for p in (a, b, c))
    x = (sa * (b[1] - c[1]) + sb * (c[1] - a[1]) + sc * (a[1] - b[1])) / d
    y = (sa * (c[0] - b[0]) + sb * (a[0] - c[0]) + sc * (b[0] - a[0])) / d
    return (x, y), math.dist((x, y), a)


def arc_over(start: Point, curves: list[Curve]) -> tuple[float, int, int] | None:
    """Radius, large-arc flag and sweep flag of the arc that all these curves lie on, if one does."""
    points = [start]
    for control, end in curves:
        begin = points[-1]
        for t in (0.25, 0.5, 0.75):
            points.append(tuple(
                (1 - t) ** 2 * p + 2 * t * (1 - t) * q + t * t * r
                for p, q, r in zip(begin, control, end)
            ))
        points.append(end)
    circle = circle_through(points[0], points[len(points) // 2], points[-1])
    if circle is None or circle[1] > 40:
        return None
    center, radius = circle
    if any(abs(math.dist(center, p) - radius) > TOLERANCE for p in points):
        return None
    angles = [math.atan2(p[1] - center[1], p[0] - center[0]) for p in points]
    steps = [math.remainder(b - a, math.tau) for a, b in zip(angles, angles[1:])]
    turn = sum(steps)
    if abs(turn) > 1.9 * math.pi or any(step * turn < 0 for step in steps):
        return None
    return radius, int(abs(turn) > math.pi), int(turn > 0)


def to_svg(path: pathops.Path) -> str:
    """Relative commands with two decimals, without the spaces a parser does not need."""
    out: list[str] = []
    at = start = (0, 0)
    exact: Point = (0.0, 0.0)

    def write(letter: str, values: list[int], flags: str = "") -> None:
        text = letter + flags
        for index, value in enumerate(values):
            digits = number(value)
            is_apart = digits.startswith("-") or (index == 0 and not flags)
            text += digits if is_apart else f" {digits}"
        out.append(text)

    def to_grid(point: Point) -> tuple[int, int]:
        return round(point[0] * 100), round(point[1] * 100)

    segments = [
        (verb, [(x / SCALE, y / SCALE) for x, y in points] if points else []) for verb, points in path
    ]
    index = 0
    while index < len(segments):
        verb, points = segments[index]
        index += 1
        if verb == pathops.PathVerb.CLOSE:
            out.append("z")
            at = start
            continue
        if verb == pathops.PathVerb.QUAD:
            # As many curves as possible in one arc
            curves = [(points[0], points[1])]
            best = arc_over(exact, curves)
            taken = 1
            while index + len(curves) - 1 < len(segments):
                following, more = segments[index + len(curves) - 1]
                if following != pathops.PathVerb.QUAD:
                    break
                curves.append((more[0], more[1]))
                if arc := arc_over(exact, curves):
                    best, taken = arc, len(curves)
            if best is not None and to_grid(curves[taken - 1][1]) != at:
                exact = curves[taken - 1][1]
                index += taken - 1
                end = to_grid(exact)
                radius, is_large, is_sweep = best
                size = number(round(radius * 100))
                write("a", [end[0] - at[0], end[1] - at[1]], f"{size} {size} 0 {is_large} {is_sweep}")
                at = end
                continue
        exact = points[-1]
        grid = [to_grid(point) for point in points]
        values = [value - at[axis] for point in grid for axis, value in enumerate(point)]
        at = grid[-1]
        if verb == pathops.PathVerb.MOVE:
            start = at
            write("m", values)
        elif not any(values):
            continue
        elif verb == pathops.PathVerb.QUAD:
            write("q", values)
        elif verb == pathops.PathVerb.CUBIC:
            write("c", values)
        elif values[1] == 0:
            write("h", values[:1])
        elif values[0] == 0:
            write("v", values[1:])
        else:
            write("l", values)
    return "".join(out)


def main() -> None:
    source = (THEME / "src/icons.tsx").read_text()
    imported = re.search(r"import \{([^}]*)\} from \"\./iconPaths\"", source)
    assert imported, "icons.tsx does not import from ./iconPaths"
    names = sorted(name.strip() for name in imported[1].split(",") if name.strip())
    dumped = subprocess.run(
        ["node", "--input-type=module", "-e", DUMP, json.dumps([name.removesuffix(FILLED) for name in names])],
        cwd=THEME, check=True, capture_output=True, text=True,
    ).stdout
    lines = [
        "// SPDX-License-Identifier: MPL-2.0",
        "// Written by ci/create-icons.py; do not edit.",
        "// Icons from Lucide (https://lucide.dev), ISC License, Copyright (c) Lucide Icons and Contributors.",
        "",
    ]
    for name, svg in zip(names, json.loads(dumped), strict=True):
        lines.append(f'export const {name} =\n  "{to_svg(filled_path(svg, name.endswith(FILLED)))}";')
    (THEME / "src/iconPaths.ts").write_text("\n".join(lines) + "\n")


if __name__ == "__main__":
    main()
