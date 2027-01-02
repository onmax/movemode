import { formatMoveChange } from "../src/change.ts"
import type { MoveEntry, MoveState } from "../src/index.ts"

const PAUSE = 200

/**
 * Passes the page's changes, as text, to `show`: at once for the first edit, then whenever the person pauses. Reading them takes every edit back and puts it
 * on again, so reading after each edit would make every edit cost as much as all the earlier ones. `read` does it now.
 */
export function watchChanges(changes: () => MoveEntry[], show: (edits: string[]) => void) {
  let revision = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  let held = false
  let touched = false
  let listed = 0

  // `changes()` ends the drag, text edit or field value in progress, so it waits for the person to end it.
  function busy() {
    let at = document.activeElement
    while (at?.shadowRoot?.activeElement) at = at.shadowRoot.activeElement
    // A field keeps the focus after Enter: only what came after the last onChange can be a value not entered yet.
    return (
      held || !!at?.matches("[contenteditable=plaintext-only], .mv-palette *") || (touched && !!at?.matches("input"))
    )
  }
  function wait() {
    clearTimeout(timer)
    timer = setTimeout(() => (busy() ? wait() : read()), PAUSE)
  }
  function cancel() {
    clearTimeout(timer)
    timer = undefined
  }
  function read() {
    const edits = changes().map(({ change }) => formatMoveChange(change))
    cancel()
    listed = edits.length
    show(edits)
    return edits
  }

  const onPointer = (event: PointerEvent) => (held = event.buttons > 0)
  const onUse = (event: Event) => {
    if (event.type !== "scroll") touched = true
    if (timer) wait()
  }
  const pointer = ["pointerdown", "pointermove", "pointerup", "pointercancel"] as const
  const use = ["pointerdown", "keydown", "input", "scroll"] as const
  for (const type of pointer) addEventListener(type, onPointer, true)
  for (const type of use) addEventListener(type, onUse, true)

  return {
    onChange({ rev, changed }: MoveState) {
      touched = false
      if (rev === revision) return
      revision = rev
      if (!changed) {
        cancel()
        listed = 0
        show([])
      } else if (listed || timer) wait()
      // The first edit shows the list at once.
      else read()
    },
    read,
    stop() {
      cancel()
      for (const type of pointer) removeEventListener(type, onPointer, true)
      for (const type of use) removeEventListener(type, onUse, true)
    },
  }
}
