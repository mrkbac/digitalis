# Design language

Digitalis is an instrument. People look at it for hours to find the one second in which a robot did something odd. Everything here follows from that: **quiet chrome, bright data.**

The numbers live in [`packages/theme`](packages/theme/src/tokens.ts). Nothing outside that package sets a color, font size, weight, radius, shadow, icon or duration of its own; the `@digitalis/design-tokens` lint rule fails on it. To see it all rendered, open **Design language** in Storybook.

## Principles

1. **The data is the brightest thing on screen.** Chrome is neutral gray. If a control draws the eye before the point cloud does, it is wrong.
2. **Orange means one of three things: now, do this, this one.** The current time, the main action, the current selection. Never decoration.
3. **Time looks the same everywhere.** One orange line for the current time and one gray line for the time under the pointer, on the timeline, in plots, states and logs.
4. **Depth comes from light, not lines.** Darker is further back. Panels are sheets on a canvas; only what covers something else has a shadow.
5. **At rest, only what you need to read.** A panel shows its title and its data. Its controls appear when it is pointed at, focused or selected.
6. **Dense, but aligned.** Small steps on one 4 px grid. Density is a feature; crowding is a missing alignment.
7. **Motion explains, then leaves.** It shows where something came from, takes under a quarter of a second, and never touches data.

## Color

Use `theme.palette`. Names say what a color is for, not what it looks like.

| Role                | Token                                           | Use for                                               |
| ------------------- | ----------------------------------------------- | ----------------------------------------------------- |
| Canvas              | `background.canvas`                             | App bar, playback bar, the gaps between sheets        |
| Sheet               | `background.default`                            | Panels                                                |
| Raised sheet        | `background.paper`                              | Sidebars, dialogs, cards                              |
| Float               | `background.menu`                               | Menus, popovers                                       |
| Text                | `text.primary`                                  | Values, titles, what the user came to read            |
| Quiet text          | `text.secondary`                                | Labels, units, timestamps, icons at rest              |
| Line                | `divider`                                       | Between rows of a table, and the edge of a float      |
| Accent              | `primary.main`                                  | The main action, the selection, focus                 |
| Time                | `time.now`, `time.hover`                        | Current time, time under the pointer                  |
| Status              | `error`, `warning`, `success`, `info`           | The state of the robot or of a request, nothing else  |

- Text has a contrast of at least 4.5:1, icons and control edges 3:1, in both themes.
- Status is never color alone: it comes with an icon or a word.
- **Data colors are not theme colors.** Series, point clouds, topic names and user-picked colors keep their own scales and may be as vivid as they like.

> **Do** color the word `ERROR` in a log row and leave the message readable.
> **Don't** paint the whole row red.

## Type

Inter for words, IBM Plex Mono for values. Digits always have equal width, so that a running value does not shake.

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

- 4 inside a group, 8 between controls, 12 to a sheet's edge, 24 inside a dialog.
- Controls are 24 high in toolbars and trees, 28 in forms, sidebars and menus, 32 in dialogs, and 44 on a touch screen.
- Group with space first, then with a background. Add a line only when both fail.

## Shape

| Token     | Radius | Use for                                              |
| --------- | ------ | ---------------------------------------------------- |
| `item`    | 4      | Rows, chips, menu items, segments                    |
| `control` | 6      | Buttons, inputs, floating legends and tools          |
| `sheet`   | 8      | Panels, sidebars, menus, cards                       |
| `dialog`  | 12     | Dialogs                                              |
| `round`   | full   | Status dots, switches, the play button               |

Corners are concentric: what sits inside takes the next step down. There are two shadows, `elevation.raised` for the selected segment and `elevation.float` for what covers other content. A panel has none.

## Icons

From `@digitalis/theme/src/icons`: one outline set, one stroke width, named by meaning.

- 14 px in rows, 16 in toolbars and buttons, 20 in the app bar and on phones, 32 in empty states.
- One meaning has one icon in the whole app. Settings are always the sliders, more is always the three dots.
- State is shown by color, never by swapping an outline for a filled icon. Only play, pause, stop and status dots are solid.
- An icon without a label has a tooltip and an accessible name.

## States

| State    | Looks like                                                                    |
| -------- | ----------------------------------------------------------------------------- |
| Rest     | Quiet: secondary icons, no frame                                              |
| Hover    | `action.hover` behind it, icon goes to primary text                           |
| Pressed  | Shrinks by 3 %                                                                |
| Focus    | 2 px accent ring, for the keyboard only; inputs get a 1 px line with a halo   |
| Selected | Row: a faint accent behind it. Segment: raised pill. Panel: 1 px accent edge          |
| Disabled | `action.disabledOpacity`, no hover. Say why in the tooltip when it isn't clear |
| Error    | Icon, short text next to the cause, and what to do                            |
| Loading  | Keep the old content. After 300 ms a thin bar at the top edge. No spinners over data |
| Empty    | 32 px icon, one sentence, at most one action                                  |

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
- What a keyboard opens many times a day, such as the command palette, opens at once.
- With reduced motion, fades stay and movement goes.

## Which component

| To                                       | Use                                         | Not                         |
| ---------------------------------------- | ------------------------------------------- | --------------------------- |
| Start the one main thing                 | `Button` contained, one per view            | Two filled buttons          |
| Offer another action                     | `Button` outlined, or text in a dialog      | A second accent color       |
| Act on a panel or row                    | Icon button with a tooltip                  | A labeled button in a toolbar |
| Choose 1 of 2 to 4                       | Segmented control (`ToggleButtonGroup`)     | Radio buttons, a select     |
| Choose 1 of 5 or more                    | Select, with search from 10                 | A segmented control         |
| Switch something on or off               | Segmented Off / On in settings, checkbox in lists | Both in one place      |
| Ask before something is lost for good    | Dialog that names what is lost              | "Are you sure?"             |
| Tell that something worked               | Nothing, if it is visible. Else a toast     | A dialog                    |
| Report a problem with one panel          | Inside that panel                           | A toast                     |

## Phone

- One panel at a time, controls at the bottom, within reach of a thumb.
- Every target is at least 44 px; what is hidden until hover is always visible.
- Inputs use 16 px text, because smaller text makes iOS zoom in.
- Dialogs and sidebars fill the screen.

## Changing this

Add a token when two screens need the same new value, and describe it here in the same change. If a screen can't follow a rule, the rule may be wrong: change it here first, then everywhere.
