// SPDX-License-Identifier: MPL-2.0

import { appendCode } from "./theme";

/** A type signature and the text that describes it, for a tooltip. */
export function cardOf({
  signature,
  documentation,
}: {
  signature: string;
  documentation: string;
}): HTMLElement {
  const card = document.createElement("div");
  card.className = "cm-card";
  const code = document.createElement("div");
  code.className = "cm-card-code";
  appendCode(code, signature);
  card.append(code);
  appendText(card, documentation);
  return card;
}

export function appendText(card: HTMLElement, documentation: string): void {
  if (documentation !== "") {
    const text = document.createElement("div");
    text.className = "cm-card-text";
    text.textContent = documentation;
    card.append(text);
  }
}
