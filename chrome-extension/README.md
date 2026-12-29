# Digitalis proxy (Chrome extension)

Chrome blocks an `https://` page from opening a `ws://` socket or fetching an
`http://` URL on anything but loopback (mixed content). This extension lets
Digitalis connect to plain `ws://` WebSocket servers, and open `http://`
catalogs, recordings, layouts, thumbnails and the Agent's own model servers
(e.g. `http://gpu-box:11434/v1`), without the "Not Secure" badge.

```
page ──MessagePort──▶ content.js ──runtime port──▶ background.js ──ws://──▶ server
```

The app uses it automatically when the page is `https:` and the URL is a
non-loopback `ws://` (`ExtensionProxySocket.ts` in the WebSocket player)
or `http://` (`util/httpProxy.ts`). `wss://`, `https://` and loopback connect
directly. Data source workers can't reach the content script, so the main thread
passes each one a channel port to it.

```
page/worker ──MessagePort──▶ content.js ──runtime port──▶ background.js ──http://──▶ server
```

Requests carry their method, headers and body; the response streams back chunk by chunk, so the Agent's SSE answers
arrive as they're generated, and aborting the request cancels the server fetch.

To show its state in **Extensions…**, the app asks for a socket to an empty address
(`players/proxyExtension.ts`). The extension must keep answering that with `attached`, `error` and
`close`.

HTTP requests run from the extension's origin (`chrome-extension://<id>`), so the
server still needs CORS headers allowing that origin or `*`
(`Access-Control-Allow-Origin`, and `Access-Control-Expose-Headers` for
`Content-Range`/`Accept-Ranges` on recordings). Without host permissions, Chrome
CORS-checks the service worker's fetch like a page's, preflight included. For
Ollama: `OLLAMA_ORIGINS=chrome-extension://*`.

## Install

1. Remove any copy loaded from a folder or zip: two copies relay every message twice.
2. Add it from the [Chrome Web Store](https://chromewebstore.google.com/detail/phikmadelohahpnmmnplakgpiinnmboo).
3. Reload the Digitalis tab.
4. Remove the "Insecure content → Allow" site setting if you set it earlier.

To work on the extension, remove the store copy, enable **Developer mode** in
`chrome://extensions`, **Load unpacked** this `chrome-extension/` folder, and reload the
Digitalis tab.

The store copy's ID is `phikmadelohahpnmmnplakgpiinnmboo`; an unpacked copy has another one. An HTTP
server whose CORS headers allow only the old copy's `chrome-extension://<id>` needs the new origin.

## Publish to the Chrome Web Store

Bump `version` in `manifest.json`, then build the upload zip (store images stay out of it):

```bash
cd chrome-extension && rm -f ../digitalis-proxy.zip && zip -r ../digitalis-proxy.zip manifest.json background.js content.js icons -x icons/icon.svg
```

Listing assets are in `store/` (440×280 promo tile, 1280×800 screenshot; the `.svg` files are
their sources, render with `rsvg-convert`). Privacy policy URL:
`https://digitalis.marko.im/chrome-extension-privacy.html`. Privacy tab: single purpose
"relays ws:// and http:// connections for the Digitalis web app"; no permissions to justify; no
remote code; data use "website content", not collected or sent to the developer.

## Scope

- Runs only on `https://digitalis.marko.im/*` and `https://licht.marko.im/*` (content script match, re-checked by the
  service worker via the sender origin).
- Asks for no permissions; relays only `ws://` and `http://` URLs.
- Binary data crosses the worker hop as is (`message_serialization` in the manifest, Chrome 148+), but
  Chrome copies it, so very high-rate topics and large downloads are slower than `wss://`/`https://`.
- Chrome drops extension messages over 64 MiB, so a larger WebSocket frame never arrives.
