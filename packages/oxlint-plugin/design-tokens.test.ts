// SPDX-License-Identifier: MPL-2.0

import { RuleTester } from "oxlint/plugins-dev";
import { describe, it } from "vitest";

import plugin from "./index";

RuleTester.describe = describe;
RuleTester.it = it;

const ruleTester = new RuleTester({
  languageOptions: { parserOptions: { lang: "tsx" } },
});

ruleTester.run("design-tokens", plugin.rules["design-tokens"], {
  valid: [
    "const s = { color: theme.palette.text.primary, fontSize: fontSize.small };",
    'const s = { color: "inherit", fontSize: "1em", borderRadius: 0, marginLeft: -1 };',
    'const s = { margin: "auto", gap: theme.spacing(0.75), padding: theme.spacing(0, 1.5) };',
    "const s = { boxShadow: `0 0 0 2px ${theme.palette.background.canvas}` };",
    "const s = { transition: `opacity ${duration.quick}ms ease` };",
    // Steps in px, where there is no theme
    'const s = { padding: 12, gap: "8px", margin: "2px 6px" };',
    "const s = { borderRadius: 2 };",
    "const s = { borderRadius: `${radius.item}px 0 0 ${radius.item}px` };",
    // Runs until the state ends
    "const s = { animation: `${blink} 1s steps(1) infinite` };",
    "const s = { animation: `${hide} 0s ${delay}ms forwards` };",
    // Data, not style
    'const SERIES = ["#4e98e2", "#f5774d"];',
    'const defaults = { gridColor: "#248eff" };',
    "const jitter = spacing.next(5);",
  ],
  invalid: [
    { code: 'const s = { color: "#fff" };', errors: [{ messageId: "color" }] },
    {
      code: "const s = { border: `1px solid rgb(0 0 0 / ${alpha})` };",
      errors: [{ messageId: "color" }],
    },
    { code: 'const e = <Icon htmlColor="#aaa" />;', errors: [{ messageId: "color" }] },
    { code: "const s = { fontSize: 10 };", errors: [{ messageId: "fontSize" }] },
    { code: 'const s = { fontSize: "0.7rem" };', errors: [{ messageId: "fontSize" }] },
    { code: "const s = { fontWeight: 700 };", errors: [{ messageId: "fontWeight" }] },
    { code: "const s = { borderRadius: 5 };", errors: [{ messageId: "radius" }] },
    {
      code: 'const s = { boxShadow: "0 1px 2px rgb(0 0 0 / 0.5)" };',
      errors: [{ messageId: "shadow" }],
    },
    { code: "const s = { padding: 5 };", errors: [{ messageId: "space" }] },
    { code: 'const s = { padding: "1px 7px" };', errors: [{ messageId: "space" }] },
    { code: 'const s = { borderRadius: "3px" };', errors: [{ messageId: "radius" }] },
    { code: "const s = { gap: theme.spacing(0.9) };", errors: [{ messageId: "space" }] },
    { code: "const s = { transition: 'opacity 80ms' };", errors: [{ messageId: "motion" }] },
    { code: 'const s = { textTransform: "uppercase" };', errors: [{ messageId: "uppercase" }] },
    {
      code: 'import CloseIcon from "@mui/icons-material/Close";',
      errors: [{ messageId: "icon" }],
    },
  ],
});
