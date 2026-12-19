# Features: movemode

Based on the library, playground, and homepage brief.

| Feature           | What it does                                                                                     | Plan | Status | Source                      |
| ----------------- | ------------------------------------------------------------------------------------------------ | ---- | ------ | --------------------------- |
| Design            | Drag into open space to place an element, or onto a line to reorder it.                          | all  | live   | src/move.ts                 |
| Select several    | Draw a box or Shift-click, move items together and undo the gesture once.                        | all  | beta   | src/move.ts                 |
| Text and deletion | Edit text in place, with bold, italic, underline, strikethrough and links, or remove an element. | all  | live   | src/move.ts                 |
| Style             | Edit display, spacing, size, type, color and borders from a panel on the card.                   | all  | live   | src/move.ts                 |
| Duplicate         | Copy an element next to the original and edit the copy.                                          | all  | live   | src/move.ts                 |
| Design dock       | A toggle with Undo, Redo and Reset while Design is on.                                           | all  | live   | src/mount.ts                |
| Rust engine       | Full geometry engine in WebAssembly by default in `mountMove`, with a JS fallback.               | all  | live   | src/engine.ts               |
| History           | Undo, redo, revert one element or reset the preview.                                             | all  | live   | src/move.ts                 |
| Agent feedback    | Copy a description of each change relative to the published page.                                | all  | live   | src/change.ts, demo/demo.ts |

## Integrations

- A host can mount a shadow root or embed the tool in a sandboxed frame (src/mount.ts, src/move.ts).

## Limits

- Changes stay in the browser. The agent edits source.
- Group moves preserve spacing and do not reorder the document.
