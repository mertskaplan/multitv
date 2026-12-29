# Interface rules

These rules hold for the application and for every plugin, for visitors and for administrators. The looks are in [web/ui.css](web/ui.css), which every page loads; the dialogs are in [web/dom.ts](web/dom.ts). Do not draw these parts again in a page's or a plugin's own stylesheet.

## Dialogs

- **A click beside a dialog closes it.** [web/dom.ts](web/dom.ts) does this for every modal `<dialog>` on the page; nothing has to be called. Esc closes it as well.
- Open dialogs with `openDialog(title, t, props, ...content)`. The title stands at the start of the header and the × at its end. Both stay in sight while the content scrolls.
- Closing never asks about unsaved changes: the ×, Esc and a click beside the dialog close it at once.
- The × is the only button that closes. No "Close" or "Cancel" at the bottom.
- A dialog that is only a picture or a notice may do without the header, but not without the × in the same corner.
- Headings inside a dialog are `h3`.
- The settings on a phone are a sheet, not a modal dialog: the wall above them stays usable.

## Buttons

- A form ends with `h('div', { class: 'foot' }, message, button)`: the message at the start, the main button at the end of the line. In a dialog the foot stays in sight.
- One `main` (filled) button for each form or row. It is named after what it does: "Save", "Add", "Send". Other buttons stand before it.
- Buttons at the bottom of a dialog or a tab stand at its end: on the right, in languages that run from right to left on the left. Only a centred announcement centres its button.
- The button that adds something to a list is the `main` button at the end of the line above that list.
- A form with a single line has its button at the end of that line.
- In the rows of a list, and above it, the button that deletes comes last. As an icon it is the bin; the × closes, clears a field or refuses. Where a text button deletes, it has the class `danger`.
- Visitors can undo a deletion from a message. Administrators are asked first (`confirm`), as theirs cannot be undone.
- Two answers that must weigh the same have no `main` button.

## Tabs

Tabs (`role="tab"`) have no box; a line in the accent colour lies under the open one.

## Form controls

| Choice | Control |
|---|---|
| On or off | Switch: `<input type="checkbox" role="switch">`; with a text in `.switches`, the text at the start and the switch at the end |
| One of two to four | Radio buttons in a `.choice` with `role="radiogroup"` |
| One of more | `select` |
| Several from a list | Checkboxes in a `.choice` |
| Filters above a list | `.chips`: buttons with `aria-pressed`; on a phone one line that scrolls sideways |

- A switch outside a form works at once. Inside a form with a "Save" button it waits for that button; what works at once there is a button.
- The label stands above its field, never only in the placeholder. Search fields and forms with a single line may use `aria-label`.

## Everywhere

- Nothing moves when something loads, changes or fails: keep its place free.
- Use the colours of [web/ui.css](web/ui.css) (`var(--accent)` …) and the logical directions (`inline-start`, `inline-end`), as some languages run from right to left.
