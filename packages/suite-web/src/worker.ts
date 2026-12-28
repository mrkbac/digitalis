// SPDX-License-Identifier: MPL-2.0

import { onRequestGet as getRoot } from "../../../functions/index.ts";
import { onRequestGet as getMarketplaceExtension } from "../../../functions/marketplace-extension.ts";

type Env = { ASSETS: { fetch: (request: Request) => Promise<Response> } };

/** The Cloudflare Worker (`wrangler.jsonc`): the web app's files plus the routes in `functions/`. */
export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (request.method === "GET" && pathname === "/marketplace-extension") {
      return await getMarketplaceExtension({ request });
    }
    if (request.method === "GET" && pathname === "/") {
      return await getRoot({ request, next: async () => await env.ASSETS.fetch(request) });
    }
    return await env.ASSETS.fetch(request);
  },
};
