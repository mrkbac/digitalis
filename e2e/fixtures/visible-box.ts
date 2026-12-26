// SPDX-License-Identifier: MPL-2.0

import { expect, Locator } from "@playwright/test";

type Box = NonNullable<Awaited<ReturnType<Locator["boundingBox"]>>>;

/** Waits until the element has a box: a panel can replace its canvas right after showing it. */
export async function visibleBox(locator: Locator): Promise<Box> {
  let box: Box | null = null;
  await expect(async () => {
    box = await locator.boundingBox();
    expect(box).not.toBeNull();
  }).toPass({ timeout: 20_000 });
  return box!;
}
