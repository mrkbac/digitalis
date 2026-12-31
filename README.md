<h1 align="center">Digitalis</h1>

<p align="center">
Open MCAP files and ROS bags in your browser, or connect to a live robot.<br>
Free and open source, no account needed.
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: light)" srcset="resources/screenshot-light.png">
    <img alt="A drive through Toronto in Digitalis: LiDAR on satellite imagery, camera, map, gauges and tracked objects" src="resources/screenshot.png">
  </picture>
</p>

## :rocket: Try it

**[Open Digitalis in your browser](https://digitalis.marko.im/)**: no install. **[Open the sample](https://digitalis.marko.im/?ds=sample-boreas)** for a camera, LiDAR, radar, GPS and IMU recording with a layout that shows off the panels, or choose **Explore sample data** on the start screen for more robotics recordings. There is also an extension [for VS Code](https://marketplace.visualstudio.com/items?itemName=mrkbac.digitalis) and, [on Open VSX](https://open-vsx.org/extension/mrkbac/digitalis), for editors built on it, such as VSCodium, Grok Build (formerly Cursor) and Devin Desktop (formerly Windsurf).

## :sparkles: Highlights

<p align="center">
  <img alt="Digitalis playing the drive: 3D, camera, map and gauges move together" src="resources/demo.webp" width="100%">
</p>

- **Fitting panels from the start**: open a recording or connect to a robot, and 3D, cameras, a map and plots of its data appear by themselves.
- **Recordings**: MCAP (with ROS 1/2, Protobuf, CDR, JSON, CBOR, MessagePack, Cap'n Proto), ROS 1 and ROS 2 bags, CSV/TSV. They are never uploaded. Broken or still-growing MCAP files open while their index is rebuilt.
- **Live data**: Foxglove WebSocket, WebTransport and Rosbridge, also over Tailscale. By default the session is recorded in the browser, so you can pause, go back and export it.
- **On your phone and offline**: one panel at a time with touch controls, and the app opens without internet once it has been loaded.
- **Compare and calculate**: open recordings side by side or on one chart, and combine topics with formulas such as `/a.x - /b.y`.
- **Panels**: 3D, Image and Camera Grid, Map (satellite, 3D buildings), Plot (FFT, histogram, thresholds), Watch, Raw Messages, Log, Topic Health, Transform Tree, Teleop, Audio, Gauge, Notes, and more.
- **Fix transforms by hand**: drag a sensor's frame in 3D, watch its points move on the camera image, and copy the result as URDF or YAML.
- **Ask the agent** to find gaps, explain a moment or build a layout, with your own OpenRouter account or a local model. With OpenRouter, the data it reads goes to the model you pick.
- **Command palette** (<kbd>Cmd/Ctrl</kbd>+<kbd>K</kbd>) for panels, topics, message paths and actions.
- **Extensions**: runs Foxglove-built extensions.

## :hammer_and_wrench: Development

Requires [Node.js](https://nodejs.org/) 26+ and [pnpm](https://pnpm.io/) (`npm install --global pnpm` switches to the version pinned in `package.json`).

```sh
git clone https://github.com/mrkbac/digitalis.git
cd digitalis
pnpm install
```

```sh
pnpm web:serve        # dev server on http://localhost:8080
pnpm web:build:prod   # production build in web/.webpack
pnpm clean            # remove build output
```

## :pencil: License

[Mozilla Public License v2.0](/LICENSE). See [CONTRIBUTING.md](CONTRIBUTING.md) to contribute.

## :star: Credits

This is a fork of **[Lichtblick](https://github.com/lichtblick-suite/lichtblick)** by BMW AG and the Lichtblick contributors, licensed under MPL 2.0. Most of this code comes from upstream Lichtblick; thank you to everyone who built and maintains it. Lichtblick itself began as a fork of [Foxglove Studio](https://github.com/foxglove/studio) by [Foxglove](https://foxglove.dev/).

The sample recordings are adapted from public datasets; see [sample credits and conversion details](packages/suite-base/src/dataSources/samples/README.md). The Boreas sample recording, shown in the pictures above, is adapted from the [Boreas dataset](https://www.boreas.utias.utoronto.ca/) (CC BY 4.0, Keenan Burnett et al., University of Toronto). Satellite imagery: Esri, Maxar, Earthstar Geographics, and the GIS User Community.
