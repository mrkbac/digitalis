// SPDX-License-Identifier: MPL-2.0

import type { RosDatatypes } from "@digitalis/suite-base/types/RosDatatypes";

/** `basicDatatypes` as its own chunk (~460 KB): only an open data source needs it, not startup. */
export async function loadBasicDatatypes(): Promise<RosDatatypes> {
  return (await import("@digitalis/suite-base/util/basicDatatypes")).basicDatatypes;
}
