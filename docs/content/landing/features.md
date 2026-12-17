# Features: movemode

Based on the library, playground, and homepage brief.

| Feature           | What it does                                                              | Plan | Status | Source                      |
| ----------------- | ------------------------------------------------------------------------- | ---- | ------ | --------------------------- |
| Move              | Drag into open space to place an element, or onto a line to reorder it.   | all  | live   | src/move.ts                 |
| Select several    | Draw a box or Shift-click, move items together and undo the gesture once. | all  | beta   | src/move.ts                 |
| Text and deletion | Edit simple text in place or remove an element from the preview.          | all  | live   | src/move.ts                 |
| History           | Undo, redo, revert one element or reset the preview.                      | all  | live   | src/move.ts                 |
| Agent feedback    | Copy a description of each change relative to the published page.         | all  | live   | src/change.ts, demo/demo.ts |

## Integrations

- A host can mount a shadow root or embed the tool in a sandboxed frame (src/mount.ts, src/move.ts).

## Limits

- Changes stay in the browser. The agent edits source.
- Group moves preserve spacing and do not reorder the document.
