# /// script
# requires-python = ">=3.12"
# dependencies = ["fonttools[woff]==4.60.1"]
# ///
# SPDX-License-Identifier: MPL-2.0
"""Cuts IBM Plex Sans to the characters the app declares: `uv run ci/create-fonts.py`.

The result is called "Digitalis Sans", because "Plex" is a Reserved Font Name of the SIL Open Font
License: a changed font must not carry it. To add characters, extend `unicode-range` in
digitalis-sans.css first.
"""

import io
import re
import urllib.request
from pathlib import Path

from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer

ASSETS = Path(__file__).parent.parent / "packages/suite-base/src/styles/assets"
SOURCE = "https://raw.githubusercontent.com/google/fonts/d50d12f162efc7bde4ce60f64b03949c56c9f317/ofl/ibmplexsans/"
FAMILY = "Digitalis Sans"
# Regular (400) to strong (600), see fontWeight in packages/theme/src/tokens.ts
WEIGHTS = {"DigitalisSans": (400, 600), "DigitalisSans-Italic": 400}
FILES = {
    "DigitalisSans": "IBMPlexSans%5Bwdth,wght%5D.ttf",
    "DigitalisSans-Italic": "IBMPlexSans-Italic%5Bwdth,wght%5D.ttf",
}
FEATURES = ["ccmp", "kern", "locl", "mark", "mkmk", "zero"]


def characters() -> set[int]:
    css = (ASSETS / "digitalis-sans.css").read_text()
    ranges = re.findall(r"U\+([0-9A-F]+)(?:-([0-9A-F]+))?", css)
    return {c for first, last in ranges for c in range(int(first, 16), int(last or first, 16) + 1)}


def create(name: str) -> None:
    with urllib.request.urlopen(SOURCE + FILES[name]) as response:
        font = TTFont(io.BytesIO(response.read()))

    options = subset.Options()
    options.layout_features = FEATURES
    options.name_IDs = [0, 1, 2, 3, 4, 5, 6, 13, 14]
    options.notdef_outline = True
    cutter = subset.Subsetter(options)
    cutter.populate(unicodes=characters())
    cutter.subset(font)
    # The instancer needs the font as if read from a file
    buffer = io.BytesIO()
    font.save(buffer)
    font = instancer.instantiateVariableFont(TTFont(buffer), {"wdth": 100, "wght": WEIGHTS[name]})

    for record in font["name"].names:
        if record.nameID in (1, 3, 4, 6, 16, 25):
            text = FAMILY.replace(" ", "") if record.nameID == 6 else FAMILY
            record.string = text + ("-Italic" if name.endswith("Italic") else "")
    font.flavor = "woff2"
    font.save(ASSETS / f"{name}.woff2")


for name in FILES:
    create(name)
