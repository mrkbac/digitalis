// SPDX-License-Identifier: MPL-2.0

import { createRoot } from "react-dom/client";

import { EmbedPage } from "@digitalis/suite-base/components/Embed/EmbedPage";
import { initI18n } from "@digitalis/suite-base/i18n";

/** The page other sites embed (`/embed`); entrypoint.tsx loads it. */
async function main(): Promise<void> {
  await initI18n();
  createRoot(document.getElementById("root")!).render(<EmbedPage />);
}

void main();
