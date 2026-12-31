# Digitalis for VS Code

Click an `.mcap`, `.bag` or `.db3` recording, or connect to a live robot, and it opens in an editor tab, with 3D,
camera images, maps, plots and all other panels of [Digitalis](https://digitalis.marko.im/).

![Clicking a recording in the VS Code file list opens it in a tab: 3D, camera, map and plots play together](https://raw.githubusercontent.com/mrkbac/digitalis/licht/resources/vscode-open.webp)

- **Starts with fitting panels:** the first layout is made for the recording you open.
- **Live robots:** connect to a foxglove_bridge or rosbridge. Saved robots are one click away, below
  the file list. Robots in your Tailscale network open without Tailscale installed: log in from the
  app's account menu.
- **Large files:** the app reads only the parts it needs, never the whole file into memory.
- **Over SSH:** in a Remote - SSH, container or WSL window the recording is read on that machine. For
  an `.mcap` file only the topics on screen are sent to you. `localhost` is the robot you are logged in to,
  with no ports to set up.
- **Compare:** select two or more `.mcap` files in the file list and open them side by side, or as one.
- **Offline:** the extension contains the whole app. Only map backgrounds need the internet.
- **Private:** your recordings are never uploaded.

![The robot arm sample in VS Code, with the gripper's path in 3D and three cameras](https://raw.githubusercontent.com/mrkbac/digitalis/licht/resources/vscode-arm.png)

## Good to know

- **CSV and TSV:** right-click the file and choose "Open with Digitalis" to plot its columns.
- **Remote windows:** install the extension there too. VS Code offers it as "Install in SSH: …".
- **Other editors:** VSCodium, Grok Build (formerly Cursor) and Devin Desktop (formerly Windsurf) install the
  extension from [Open VSX](https://open-vsx.org/extension/mrkbac/digitalis): search for "Digitalis" in their
  extensions view. We tried VSCodium, but not the other two yet.
- **Open in Browser** (tab bar and file menu) opens the same recording in your browser.
  It works while the VS Code window stays open.
- **Robots for a whole team:** put `digitalis.robots` into the project's `.vscode/settings.json`.
- **Shortcuts:** VS Code's shortcuts work inside the app, except those the app uses itself, like
  Ctrl/Cmd+K for its command palette.
- **Layouts** stay on this computer until you log in from the app's account menu. They then follow your
  account, and you see the ones your team shares. The login page opens in your browser. Without an account,
  a second window open at the same time has its own layouts.
- Playing camera images and point clouds over SSH needs a connection as fast as their data. Files
  other than `.mcap` are sent with all their topics.

Something doesn't work? [Tell us on GitHub](https://github.com/mrkbac/digitalis/issues).

The drive in the pictures is adapted from the
[Boreas dataset](https://www.boreas.utias.utoronto.ca/) (CC BY 4.0, Keenan Burnett et al., University of
Toronto), the robot arm from the [DROID dataset](https://droid-dataset.github.io/) (CC BY 4.0, Alexander
Khazatsky et al.). Map: OpenFreeMap, © OpenStreetMap contributors.
