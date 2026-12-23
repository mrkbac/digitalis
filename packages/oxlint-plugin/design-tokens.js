// SPDX-License-Identifier: MPL-2.0

const SPACING_STEPS = new Set([0, 0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4]);

const COLOR = /#[0-9a-f]{3,8}\b|\b(?:rgb|hsl)a?\(/i;
const COLOR_PROPERTY =
  /^(?:color|fill|stroke|background|backgroundColor|backgroundImage|outline|outlineColor|border(?:Top|Right|Bottom|Left|Inline|Block)?(?:Color)?)$/;
const SPACE_PROPERTY =
  /^(?:gap|rowGap|columnGap|(?:padding|margin)(?:Top|Right|Bottom|Left|(?:Inline|Block)(?:Start|End)?)?)$/;
/** The same steps in px, for styles without a theme: canvases, maps, inline styles. */
const PIXEL_STEPS = new Set([...SPACING_STEPS].map((step) => step * 8));
/** A running state repeats until it ends, so it has its own pace; "0s" is no motion. */
const TIME = /\b(?!0m?s\b)\d*\.?\d+m?s\b(?!.*\binfinite\b)/s;
const SIZE = /\d(?:px|rem|em)?$/;

/** The text of a string or of the fixed parts of a template, or the value of a number. */
function literalValue(node) {
  if (node?.type === "Literal") {
    return typeof node.value === "string" || typeof node.value === "number"
      ? node.value
      : undefined;
  }
  if (node?.type === "TemplateLiteral") {
    return node.quasis.map((quasi) => quasi.value.raw).join("\0");
  }
  if (node?.type === "UnaryExpression" && node.operator === "-") {
    const value = literalValue(node.argument);
    return typeof value === "number" ? -value : undefined;
  }
  return undefined;
}

/**
 * Styles use the design language's values (DESIGN.md, packages/theme) instead of their own. Looks
 * at style properties by name, so colors that are data (series, defaults of a setting) pass.
 */
module.exports = {
  meta: {
    type: "problem",
    schema: [],
    defaultOptions: [],
    messages: {
      color: "Use a color from theme.palette (DESIGN.md, Color).",
      fontSize: "Use a Typography variant or fontSize from @digitalis/theme (DESIGN.md, Type).",
      fontWeight: "Use fontWeight from @digitalis/theme (DESIGN.md, Type).",
      radius: "Use radius from @digitalis/theme (DESIGN.md, Shape).",
      shadow: "Use theme.palette.elevation (DESIGN.md, Shape).",
      space: "Use theme.spacing with 0.25, 0.5, 0.75, 1, 1.5, 2, 3 or 4 (DESIGN.md, Space).",
      motion: "Use duration from @digitalis/theme (DESIGN.md, Motion).",
      uppercase: "Text is in sentence case (DESIGN.md, Type).",
      icon: "Import icons from @digitalis/theme/src/icons (DESIGN.md, Icons).",
    },
  },

  create(context) {
    const check = (name, valueNode) => {
      const value = literalValue(valueNode);
      if (value == undefined) {
        return;
      }
      const report = (messageId) => {
        context.report({ node: valueNode, messageId });
      };
      const isSize = typeof value === "number" || SIZE.test(value);
      if (name === "fontSize") {
        if (isSize && value !== "1em") {
          report("fontSize");
        }
      } else if (name === "fontWeight") {
        if (typeof value === "number" || value === "bold" || value === "normal") {
          report("fontWeight");
        }
      } else if (name === "borderRadius") {
        // A mark up to 4 px thick is rounded to half its thickness
        if (typeof value === "number" ? value > 2 : /[1-9]\d*(?:px|r?em)/.test(value)) {
          report("radius");
        }
      } else if (name === "boxShadow") {
        // A ring or an inset line drawn with a theme color is a border, not a shadow
        if (typeof value === "string" && COLOR.test(value)) {
          report("shadow");
        }
      } else if (name === "textTransform") {
        if (value === "uppercase") {
          report("uppercase");
        }
      } else if (/^(?:transition|animation)(?:Duration|Delay)?$/.test(name)) {
        if (typeof value === "string" && TIME.test(value)) {
          report("motion");
        }
      } else if (SPACE_PROPERTY.test(name)) {
        // A 1px nudge aligns to a border; it is not spacing
        const isStep =
          typeof value === "number"
            ? Math.abs(value) === 1 || PIXEL_STEPS.has(Math.abs(value))
            : !/\drem\b/.test(value) &&
              [...value.matchAll(/([\d.]+)px\b/g)].every(([, px]) => PIXEL_STEPS.has(Number(px)));
        if (!isStep) {
          report("space");
        }
      } else if (COLOR_PROPERTY.test(name)) {
        if (typeof value === "string" && COLOR.test(value)) {
          report("color");
        }
      }
    };

    return {
      Property(node) {
        if (!node.computed) {
          check(node.key.type === "Identifier" ? node.key.name : node.key.value, node.value);
        }
      },
      JSXAttribute(node) {
        if (["color", "fill", "stroke", "htmlColor"].includes(node.name.name)) {
          const value = node.value;
          check(
            node.name.name === "htmlColor" ? "color" : node.name.name,
            value?.type === "JSXExpressionContainer" ? value.expression : value,
          );
        }
      },
      CallExpression(node) {
        const { callee } = node;
        const isSpacing =
          (callee.type === "Identifier" && callee.name === "spacing") ||
          (callee.type === "MemberExpression" &&
            callee.property.name === "spacing" &&
            callee.object.name === "theme");
        if (!isSpacing) {
          return;
        }
        for (const argument of node.arguments) {
          const value = literalValue(argument);
          if (typeof value === "number" && !SPACING_STEPS.has(Math.abs(value))) {
            context.report({ node: argument, messageId: "space" });
          }
        }
      },
      ImportDeclaration(node) {
        if (node.source.value.startsWith("@mui/icons-material")) {
          context.report({ node, messageId: "icon" });
        }
      },
    };
  },
};
