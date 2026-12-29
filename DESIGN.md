# Design language

Digitalis is an instrument. People look at it for hours to find the one second in which a robot did something odd. Everything here follows from that: **quiet chrome, bright data.** Quiet does not mean flat: the frame is a clear shape around the data, so that you always see what is a tool and what is data.

The numbers live in [`packages/theme`](packages/theme/src/tokens.ts). Nothing outside that package sets a color, font size, weight, radius, shadow, icon or duration of its own; the `@digitalis/design-tokens` lint rule fails on it, except in the files that hold colors for data, such as palettes for series.

## Principles

1. **The data is the brightest thing on screen.** Chrome is neutral gray. If a control draws the eye before the point cloud does, it is wrong.
2. **Orange means one of three things: now, do this, this one.** The current time, the main action, the current selection. Never decoration. Where it stands for something, it is a full, saturated area rather than a tint.
3. **Time looks the same everywhere.** One orange line for the current time and one gray line for the time under the pointer, on the timeline, in plots, states and logs.
4. **Depth comes from light.** Panels, sidebars and the playback bar are sheets that float on the canvas with rounded corners and a hairline around them. The data in them is the darkest surface in the dark theme and the whitest in the light one; tools sit on a surface nearer to the canvas. Only what covers something else has a wide shadow.
5. **At rest, only what you need to read.** A panel shows its title, its data and quiet gray buttons. With compact panels on, the buttons also hide until the panel is pointed at, focused or selected.
6. **Dense, but aligned.** Small steps on one 4 px grid. Density is a feature; crowding is a missing alignment.
7. **Motion explains, then leaves.** It shows where something came from, takes under a quarter of a second, and never touches data.

## Color

Use `theme.palette`. Names say what a color is for, not what it looks like.

| Role                | Token                                           | Use for                                               |
| ------------------- | ----------------------------------------------- | ----------------------------------------------------- |
| Canvas              | `background.canvas`                             | The frame: app bar, the gaps between sheets |
| Strip               | `background.strip`                              | The title bar of a panel                              |
| Well                | `background.well`                               | What tabs stand on, a step below the frame            |
| Deep well           | `background.deepWell`                           | The same, for a row of tabs above another row         |
| Data                | `background.default`                            | What a panel or page shows                            |
| Tools               | `background.side`                               | Sidebars, the playback bar, cards on a page           |
| Raised              | `background.paper`                              | Dialogs, cards inside a panel                         |
| Float               | `background.menu`                               | Menus, popovers                                       |
| Text                | `text.primary`                                  | Values, titles, what the user came to read            |
| Quiet text          | `text.secondary`                                | Labels, units, timestamps, icons at rest              |
| Line                | `divider`                                       | Between rows of a table, and the edge of a float      |
| Accent, as text     | `primary.main`                                  | Selected icons and words, focus                       |
| Accent, as an area  | `accent.fill` with `accent.onFill`, `accent.edge` | The main button, play; the edge of the selected panel, the marker of the open view |
| Time                | `time.now`, `time.hover`                        | Current time, time under the pointer                  |
| Status              | `error`, `warning`, `success`, `info`           | The state of the robot or of a request, nothing else  |

- Text has a contrast of at least 4.5:1, icons and control edges 3:1, in both themes. Text that steps back (a hidden topic, a log row still to come) takes `text.secondary`, never opacity.
- Status is never color alone: it comes with an icon or a word.
- **Data colors are not theme colors.** Series, point clouds, topic names and user-picked colors keep their own scales and may be as vivid as they like. A topic name keeps its colors in a hidden or turned off row too: they are how people find it.

> **Do** color the word `ERROR` in a log row and leave the message readable.
> **Don't** paint the whole row red.

## Type

IBM Plex Sans for words, its sibling IBM Plex Mono for values. Our cut of the first is called Digitalis Sans, because its license reserves the name (`ci/create-fonts.py`). Digits always have equal width, so that a running value does not shake.

| Token     | Size / line | Variant                | Use for                                    |
| --------- | ----------- | ---------------------- | ------------------------------------------ |
| `small`   | 11 / 16     | `caption`, `overline`  | Captions, units, table heads, axis labels  |
| `base`    | 12 / 16     | `body2`, `subtitle2`   | Controls, lists, trees, values             |
| `reading` | 13 / 20     | `body1`, `subtitle1`   | Dialogs, docs, anything read as a sentence |
| `title`   | 16 / 24     | `h4`                   | Title of a dialog or page                  |
| `display` | 24 / 32     | `h1`                   | One number or headline that owns its space |

- Three weights: 400 for text, 500 for labels, buttons and the selected item, 600 for titles.
- Sentence case everywhere. No capitals for emphasis.
- Mono is for what a machine wrote: values, paths being edited, logs, code. Not for labels.

> **Do** separate a label from its value with gray and white.
> **Don't** do it with a second font size.

## Space and size

`theme.spacing` on these steps only: **2, 4, 6, 8, 12, 16, 24, 32** px (`0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4`).

- Where there is no theme, such as in a drawing, use the same steps in px.
- 4 inside a group, 8 between controls, 12 to a sheet's edge, 24 inside a dialog.
- Controls are 24 high in toolbars and trees, 28 in forms, sidebars and menus, 32 in dialogs, and 44 on a touch screen. Whatever is pressed is at least 24 × 24; a padding with a negative margin gets there without moving anything.
- **Nothing jumps.** A control whose text changes (speed, counts, times) is as wide as its longest text. What comes and goes keeps its place, comes after the things it stands beside, or floats above them. The shown tab has the same width as when it rests. A large number in the middle of a panel is a `steadyReading`: its digits stay where they are whatever the sign.
- Every control has a name for a screen reader: the label beside it, or its tooltip. A visible word is part of that name.
- Group with space first, then with a background. Add a line only when both fail.

## Shape

| Token     | Radius | Use for                                              |
| --------- | ------ | ---------------------------------------------------- |
| `item`    | 4      | Rows, chips, menu items, segments                    |
| `control` | 6      | Buttons, inputs, floating legends and tools          |
| `sheet`   | 10     | Panels, sidebars, the playback bar, menus, cards     |
| `dialog`  | 14     | Dialogs                                              |
| `round`   | full   | Status dots, switches, the play button               |

Corners are concentric: what sits inside takes the next step down. There are three shadows: `elevation.sheet` is the hairline around a sheet on the canvas, `elevation.raised` is for the selected segment, and `elevation.float` for what covers other content. Sheets are 3 px apart.

- A mark up to 4 px thick, such as a bar or a slider's track, is rounded to half its thickness.
- A label over a camera image, a map or the 3D scene is `overlay.text` on `overlay.background` in both themes, since the picture behind it can have any color.

## Icons

From `@digitalis/theme/src/icons`: one outline set, one stroke width, named by meaning.

- Add an icon by its Lucide name in `icons.tsx`, then run `uv run ci/create-icons.py`. It turns the strokes into filled shapes: the browser redraws strokes slowly, and many icons sit next to values that change in every frame.
- 14 px in rows, 16 in toolbars and buttons, 20 in the app bar and on phones, 32 in empty states.
- One meaning has one icon in the whole app. A panel's settings are the sliders, the app's settings are the gear, more is always the three dots.
- State is shown by color, never by swapping an outline for a filled icon. Only play, pause, stop and status dots are solid.
- An icon without a label has a tooltip and an accessible name.

## States

| State    | Looks like                                                                    |
| -------- | ----------------------------------------------------------------------------- |
| Rest     | Quiet: secondary icons, no frame                                              |
| Hover    | `action.hover` behind it, icon goes to primary text                           |
| Pressed  | Shrinks by 3 %                                                                |
| Focus    | 2 px accent ring, for the keyboard only; inputs get a 1 px line with a halo   |
| Selected | Row: a faint accent behind it. Segment: raised pill. Panel: accent edge and icon |
| Disabled | `action.disabledOpacity`, no hover. Say why in the tooltip when it isn't clear |
| Error    | Icon, short text next to the cause, and what to do                            |
| Loading  | Keep the old content. After 300 ms a thin bar at the top edge. No spinners over data |
| Empty    | `EmptyState`: the panel's icon at 32 px, one sentence, at most one action      |

- The highlight of a row in a list, tree or menu is rounded and clear of the edges on both sides (`ListItemButton`). Rows with a line between them, as in tables, and lines of text light up from edge to edge.

> **Do** write "No messages on this topic yet".
> **Don't** write "No data" or show an empty frame.

## Motion

| Token   | Time   | Use for                              |
| ------- | ------ | ------------------------------------ |
| `quick` | 100 ms | Hover, press, everything that leaves |
| `base`  | 180 ms | Menus, switches, segments            |
| `slow`  | 240 ms | Dialogs, sidebars                    |

- `EASE_OUT` for what appears, `EASE_IN_OUT` for what travels.
- Animate opacity, `translate` and `scale` only. Layout and data never animate.
- What slides in slides out again, to the same side, and faster. While it leaves it takes no input and no room, so the panels change size once.
- The 3D view travels to a new place (recenter, zoom to data) in `slow`, so you see where you went. Dragging it ends the trip.
- An icon that takes the place of another, such as the tick after a copy, comes in with `--animation-swap-in`.
- No animation where you go back and forth to compare: tabs, panels, 2D and 3D.
- What a keyboard opens many times a day, such as the command palette, opens at once.
- An animation that runs as long as something goes on, such as a scan, has its own pace.
- With reduced motion, fades stay and movement goes.
- What moves with playback moves by `translate` in a layer of its own (`PlayheadRail`), never by `left` or `width`.
- A box that scrolls has no rounded corners of its own: round the box around it. Otherwise it is masked again in every frame.

## The 3D scene

- What the panel adds itself (grid, frame lines, names) is gray and thin. Color belongs to the data.
- Intensity colors span the typical values, so that a few bright reflectors don't darken the rest. Other fields show their full range.
- Depth comes from shading along edges between points, never from changing a point's position or size.
- Names keep one size on screen. A name that would cover another is hidden.
- A new default applies only where a layout holds no value of its own.

## Which component

| To                                       | Use                                         | Not                         |
| ---------------------------------------- | ------------------------------------------- | --------------------------- |
| Start the one main thing                 | `Button` contained, one per view            | Two filled buttons          |
| Offer another action                     | `Button` outlined, or text: both neutral    | A second accent color       |
| Act on a panel or row                    | Icon button with a tooltip                  | A labeled button in a toolbar |
| Choose 1 of 2 to 4                       | Segmented control (`ToggleButtonGroup`)     | Radio buttons, a select     |
| Choose 1 of 5 or more                    | Select, with search from 10                 | A segmented control         |
| Switch something on or off               | Segmented Off / On in settings, checkbox in lists | Both in one place      |
| Close or cancel a dialog                 | `Button` outlined, left of the main one     | Orange text, or the last place |
| Lead somewhere else                      | `Link`: the text's color, underlined        | An orange link              |
| Ask before something is lost for good    | Dialog that names what is lost              | "Are you sure?"             |
| Tell that something worked               | Nothing, if it is visible. Else a toast: a sheet with a colored icon | A dialog                    |
| Report a problem with one panel          | Inside that panel                           | A toast                     |

## The frame

| Part             | What it is                                                                                          |
| ---------------- | --------------------------------------------------------------------------------------------------- |
| App bar          | Left: the menu and what adds to the layout. Middle: the command center. Right: sidebars and account |
| Command center   | What is open, its actions, and the way to every command                                             |
| Sheets           | Sidebars, panels and the playback bar on the canvas                                                 |
| Playback bar     | The timeline over its controls. Play is the one filled button of the workspace                      |

- **Only what can be switched looks like a tab.** The shown tab has the color of what lies below it and two curved shoulders (`connectedTab`), and stands on the well. Tabs beside it are quiet text; on hover a pill lights up behind it, clear of the shown tab and weaker than it (`restingTab`). This goes for the sidebars and the Tab panel. No line lies between the shown tab and what it shows. The shown tab always has its close button; the others get it on hover. Renaming edits the title in place, without a box.
- A panel's title is no tab: it is the panel's icon and name on a flat title bar, or only its icon where an input beside it says what the panel shows. The icon turns into the grip under the pointer.
- The line around a sheet is one even hairline (`elevation.sheet`). Panels draw it as a border (`elevation.edge`), because the layout clips what lies outside. Never draw it as an overlay on data: that costs time on every frame.
- The Tab panel is one sheet: its tabs and the panels below lie on the same well. A row of tabs with another row right below stands one step deeper (`background.deepWell`), so that its shown tab joins the row below like any other.
- The selected panel has one line around it: its hairline turns orange.
- A selected row is rounded and keeps a little distance from the edge of its list.
- The gap between sheets is 3 px (`SHEET_GAP`): enough to tell them apart, and the room goes to the data. A narrow window has no gaps: every sheet fills the screen.
- A divider that can be moved shows a line with round ends while it is pointed at or moved (`dividerLine`); the border of the selected panel steps back meanwhile, so that only one line is orange.
- No `backdrop-filter` on anything that stays over a panel: the browser blurs what is below again in every frame of playback. Use a background that is 92 % opaque.
- The open screen starts with one large input and a few cards that say what can be done. Lists come after.

## Panels: where things are

Whoever knows one panel knows them all. The same action has the same place, icon and name everywhere.

| Place                                | Holds                                                                                     |
| ------------------------------------ | ----------------------------------------------------------------------------------------- |
| Toolbar, left                        | The panel's icon and title, then the input that picks its topic or path, if it has one                |
| Toolbar, right                       | The panel's own tools, then always fullscreen, logs, settings, More                        |
| Filter bar, directly below the toolbar | Search and filter: icon, text, count, match case, regex, then what else narrows the list |
| Floating, top right                  | Tools of a panel that is one big picture: 3D, image, map, graph                            |
| End of a row                         | Actions on that row: on hover or focus, always visible where nothing hovers                |
| More menu                            | Export and copy of the whole panel, then layout actions. Right-click offers the same       |
| Settings sidebar                     | Everything set once and kept                                                               |

Tools are ordered by what they do, in the toolbar and in the floating column:

1. **Go**: previous, next
2. **View**: reset view, zoom to data, zoom tool, camera
3. **Measure**
4. **Show**: legend, tree or list, expand or collapse all, compare
5. **Find**: opens the filter bar where it isn't always shown
6. **Add**

Row actions run from harmless to final: copy, filter, open in another panel, edit, duplicate, remove.

| Action                                       | Name                   | Icon                     |
| -------------------------------------------- | ---------------------- | ------------------------ |
| Undo zooming and panning                     | Reset view             | `RestoreIcon`            |
| Fit everything there is                      | Zoom to data           | `FitViewIcon`            |
| Measure in the panel                         | Measure                | `MeasureIcon`            |
| Copy a value, a row, the panel               | Copy value, Copy …     | `CopyIcon`               |
| Save a file                                  | Download …             | `DownloadIcon`           |
| Take something out of the panel or delete it | Remove …, Delete …     | `DeleteIcon`             |
| Close a view, clear a field                  | Close, Clear           | `CloseIcon`              |
| Open or close every node                     | Expand all, Collapse all | `ExpandAllIcon`, `CollapseAllIcon` |
| Move to the one before or after              | Previous …, Next …     | `ArrowUpIcon`, `ArrowDownIcon` in lists, `ChevronLeftIcon`, `ChevronRightIcon` along time |

- A tool that changes what the pointer does, or that opens something, is orange while it is on and stays visible when the pointer leaves. A legend or tree view is not: the panel itself shows that it is on.
- A floating column starts with the button that opens its pane, such as Inspect.
- A tool that can't be used right now is disabled, not gone, unless the panel can never use it.
- Panels declare their buttons in `buttons.ts`; a test checks names, icons and order.

## Phone

- One panel at a time, controls at the bottom, within reach of a thumb.
- Every target is at least 44 px; what is hidden until hover is always visible.
- Inputs use 16 px text, because smaller text makes iOS zoom in.
- Dialogs and sidebars fill the screen.

## Changing this

Add a token when two screens need the same new value, and describe it here in the same change. If a screen can't follow a rule, the rule may be wrong: change it here first, then everywhere.
