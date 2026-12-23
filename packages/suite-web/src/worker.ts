// SPDX-License-Identifier: MPL-2.0

import { onRequestGet } from "../../../functions/marketplace-extension.ts";

type Env = { ASSETS: { fetch: (request: Request) => Promise<Response> } };

/** The Cloudflare Worker (`wrangler.jsonc`): the web app's files plus the routes in `functions/`. */
export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (request.method === "GET" && new URL(request.url).pathname === "/marketplace-extension") {
      return await onRequestGet({ request });
    }
    return await env.ASSETS.fetch(request);
  },
};
