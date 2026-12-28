# Digitalis for VS Code

Click an `.mcap` or `.bag` recording and it opens in an editor tab, with 3D, camera images, maps, plots
and all other panels of [Digitalis](https://digitalis.marko.im/).

![Digitalis with a drive recording: 3D view, camera images, map and plots](https://raw.githubusercontent.com/mrkbac/digitalis/licht/resources/screenshot.png)

- **Starts with fitting panels:** the first layout is made for the recording you open.
- **Large files:** the app reads only the parts it needs, never the whole file into memory.
- **Robots and servers:** in a Remote - SSH, container or WSL window the recording is read on that
  machine. For `.mcap` files only the topics on screen are sent to you.
- **Offline:** the extension contains the whole app. Only map backgrounds need the internet.
- **Private:** your recordings are never uploaded.

## Good to know

- **Remote windows:** install the extension there too. VS Code offers it as "Install in SSH: …".
- **Open in Browser with Digitalis** (tab bar and file menu) opens the same recording in your browser.
  It works while the VS Code window stays open.
- **Shortcuts:** VS Code's shortcuts work inside the app, except those the app uses itself, like
  Ctrl/Cmd+K for its command palette.
- **Layouts** stay on this computer, because signing in doesn't work in VS Code. A second window open at
  the same time has its own layouts.
- Playing camera images and point clouds over SSH needs a connection as fast as their data. `.bag`
  files are always sent with all their topics.

Something doesn't work? [Tell us on GitHub](https://github.com/mrkbac/digitalis/issues).

The recording in the picture is adapted from the
[Boreas dataset](https://www.boreas.utias.utoronto.ca/) (CC BY 4.0, Keenan Burnett et al., University of
Toronto).
