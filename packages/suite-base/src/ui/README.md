# Our components

The controls of the app: buttons, fields, menus, dialogs, lists, tables. Import them from
`@digitalis/suite-base/ui`. How they should look is in [`DESIGN.md`](../../../../DESIGN.md);
Storybook shows them under "Design language".

## Who does what

[Base UI](https://base-ui.com) brings the behavior that is hard to get right (focus, keyboard,
positioning, screen readers) and no look. It is used only in this folder, so an update of it is
checked here.

| On Base UI                                                    | Plain HTML and CSS                                             |
| ------------------------------------------------------------- | -------------------------------------------------------------- |
| Menu, Select, Popover, Popper, Dialog, Drawer, Tooltip, Toasts, Tabs, Slider, Accordion, Collapse | Buttons, fields, checkboxes, lists, tables, chips, alerts, progress |

`Autocomplete` is our own: one field for a single choice, several, or free text. Base UI has a
Combobox and an Autocomplete for that; moving to them means changing every place that uses ours.

## Styles

- Each file has a CSS file next to it, with classes that start with `ui-`.
- All of it is in `@layer ui`. Styles outside a layer win over it, so a CSS Module can change a
  component with a single class, without `!important`.
- Colors, sizes and durations are the variables of `packages/theme/src/theme.css`. That file is
  generated from the TypeScript tokens: change those, then run `themeCss.test.ts` with `-u`.
- States are classes too: `ui-selected`, `ui-disabled`, `ui-error`. `ui-focused` is only for a field
  that gets the `focused` prop; for real focus use `:focus-within`.
- `theme/cssModules.test.ts` finds classes and variables that don't exist or that nothing uses.

## Changing something

- Add a prop when a second place needs it. For one place, pass a `className`.
- Popups render where `usePopupPlace` says, which may be another window: a panel can be in its own.
  Never use `document.body` directly.
- Base UI tooltips don't open on touch. Ours show while a finger rests on the control.
- Focus goes back to where it was by `useFocusReturn`, not by Base UI, hence `finalFocus={false}`
  on every popup: Base UI returns it after the closing animation, when it may have moved on.
- `Popper` is a hint that never takes focus, so it stands on Base UI's Tooltip, not its Popover.
- A list that can be searched is `Select` with the `search` prop.
- A menu doesn't close when an item is picked; the item's `onClick` does that.
- Messages: call `showToast` from `ui/toast`, from anywhere, also outside React.
- `popups.test.tsx` and `controls.test.tsx` test behavior, not looks. Add a case when you fix a bug.
