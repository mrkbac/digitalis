// SPDX-License-Identifier: MPL-2.0

import { MARKETPLACE_URL } from "../packages/suite-base/src/util/extensionMarketplace.ts";

/**
 * Cloudflare Pages Function: `/marketplace-extension?id=<extension id>` returns the extension's
 * .foxe file. Extensions are GitHub release files, which browsers can't read from another site (no
 * CORS headers). It takes an id, not a URL, so it can only serve files the marketplace lists.
 */
export async function onRequestGet({ request }: { request: Request }): Promise<Response> {
  const id = new URL(request.url).searchParams.get("id");
  const list = await fetch(MARKETPLACE_URL);
  if (!list.ok) {
    return new Response("Could not load the marketplace list", { status: 502 });
  }
  const extensions = (await list.json()) as { id: string; foxe?: string }[];
  const url = extensions.find((extension) => extension.id === id)?.foxe;
  if (url == undefined || !url.startsWith("https://")) {
    return new Response("Not in the marketplace", { status: 404 });
  }
  const file = await fetch(url);
  if (!file.ok) {
    return new Response("Could not download the extension", { status: 502 });
  }
  return new Response(file.body, {
    headers: {
      "Content-Type": "application/octet-stream",
      "Content-Disposition": "attachment",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
