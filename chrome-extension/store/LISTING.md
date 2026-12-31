# Chrome Web Store listing

Texts and pictures for the store page of the Digitalis proxy. Uploading is done by hand in the
[developer dashboard](https://chrome.google.com/webstore/devconsole), so a change here reaches the store only then.

## Short description

Comes from `description` in `manifest.json`, so it changes only with a new version.

## Detailed description

```
Digitalis proxy connects the Digitalis web app (digitalis.marko.im) to servers that only speak ws:// or http://.

Digitalis is a free viewer for robot recordings and live robots. It runs on an https:// page, and Chrome blocks such pages from opening plain ws:// and http:// connections to other machines. Robots and lab servers rarely have a certificate. With this extension you can reach them without changing Chrome's security settings.

What it does
• Connects Digitalis to live robots over ws://, for example foxglove_bridge or rosbridge.
• Opens recordings, recording catalogs, layouts and map tiles from http:// servers.
• Lets the assistant in Digitalis use a model server in your network, such as Ollama.

How to use it
1. Add the extension and reload the Digitalis tab.
2. Enter the address, for example ws://robot.local:8765, and press Open. There is nothing to set up.
Settings > Extensions in Digitalis shows whether the extension is working.

Private
• Asks for no permissions and runs only on the Digitalis site.
• Data goes only between your browser and the server you entered. Nothing is collected, stored or sent to the developer.
• Open source: https://github.com/mrkbac/digitalis/tree/licht/chrome-extension

Good to know
• You don't need it for localhost, wss:// or https:// addresses.
• http:// servers must allow the extension's origin with CORS headers.
• Needs Chrome 148 or newer.
```

## Fields

| Field | Value |
| --- | --- |
| Category | Developer Tools |
| Language | English |
| Homepage URL | `https://digitalis.marko.im/` |
| Support URL | `https://github.com/mrkbac/digitalis/issues` |
| Privacy policy | `https://digitalis.marko.im/chrome-extension-privacy.html` |

## Pictures

The store takes one to five screenshots of 1280x800 and shows them at 640x400.

| File | Where |
| --- | --- |
| [`screenshot-1-live-1280x800.jpg`](../../resources/chrome-store/screenshot-1-live-1280x800.jpg) | Screenshot 1 |
| [`screenshot-2-http-1280x800.jpg`](../../resources/chrome-store/screenshot-2-http-1280x800.jpg) | Screenshot 2 |
| [`screenshot-3-how-1280x800.jpg`](../../resources/chrome-store/screenshot-3-how-1280x800.jpg) | Screenshot 3 |
| [`promo-440x280.jpg`](../../resources/chrome-store/promo-440x280.jpg) | Small promo tile |
| [`marquee-1400x560.jpg`](../../resources/chrome-store/marquee-1400x560.jpg) | Marquee promo tile |

The pictures show recordings adapted from the [Boreas dataset](https://www.boreas.utias.utoronto.ca/)
(CC BY 4.0, Keenan Burnett et al., University of Toronto) and the
[DROID dataset](https://droid-dataset.github.io/) (CC BY 4.0, Alexander Khazatsky et al.).
