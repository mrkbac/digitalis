// SPDX-License-Identifier: MPL-2.0

/**
 * Cloudflare Pages Function for `/`. Other sites can't frame the app itself (it is signed in and can
 * control robots), so a frame that asks for it gets the embed page instead. `next` serves the app.
 */
export async function onRequestGet({
  request,
  next,
}: {
  request: Request;
  next: () => Promise<Response>;
}): Promise<Response> {
  if (request.headers.get("Sec-Fetch-Dest") !== "iframe") {
    return await next();
  }
  return new Response(undefined, {
    status: 302,
    headers: {
      Location: `/embed${new URL(request.url).search}`,
      "Cache-Control": "no-store",
      Vary: "Sec-Fetch-Dest",
    },
  });
}
