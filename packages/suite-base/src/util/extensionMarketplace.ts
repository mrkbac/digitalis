// SPDX-License-Identifier: MPL-2.0

// functions/marketplace-extension.ts imports this file too, so it must not import app code.

export const MARKETPLACE_URL =
  "https://raw.githubusercontent.com/foxglove/studio-extension-marketplace/main/extensions.json";

/**
 * Downloads a marketplace extension's .foxe file through the site's own server (see
 * functions/marketplace-extension.ts) and checks it against the marketplace's checksum.
 */
export async function downloadMarketplaceExtension(extension: {
  readonly id: string;
  readonly sha256sum?: string;
}): Promise<Uint8Array<ArrayBuffer>> {
  const response = await fetch(`/marketplace-extension?id=${encodeURIComponent(extension.id)}`);
  // A server without the function answers with the app's page
  if (!response.ok || response.headers.get("Content-Type") !== "application/octet-stream") {
    throw new Error("The download failed. Download the .foxe file and drop it on the app instead.");
  }
  const data = new Uint8Array(await response.arrayBuffer());
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", data)).toHex();
  if (digest !== extension.sha256sum?.toLowerCase()) {
    throw new Error("The downloaded file doesn't match the marketplace's checksum.");
  }
  return data;
}

/**
 * Marketplace IDs drop what the app keeps in an installed extension's ID: "Daniel Clapp.name" is
 * "danielclapp.name" in the marketplace. Compares the publisher without case or other characters.
 */
export function isSameMarketplaceId(installedId: string, marketplaceId: string): boolean {
  const normalize = (id: string) => {
    const dot = id.indexOf(".");
    const publisher = dot === -1 ? "" : id.slice(0, dot);
    return `${publisher.toLowerCase().replace(/[^a-z0-9_]+/g, "")}.${id.slice(dot + 1).toLowerCase()}`;
  };
  return normalize(installedId) === normalize(marketplaceId);
}

/** The installed copy of a marketplace entry. Entries without a namespace install into "local". */
export function findInstalledExtension<
  T extends { readonly id: string; readonly namespace?: string },
>(
  installed: readonly T[] | undefined,
  { id, namespace = "local" }: { readonly id: string; readonly namespace?: string },
): T | undefined {
  return installed?.find(
    (info) => info.namespace === namespace && isSameMarketplaceId(info.id, id),
  );
}
