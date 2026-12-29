import { MOVE_GUIDE } from "../src/change.ts"

export function message(edits: string[]) {
  return [MOVE_GUIDE, ...edits].join("\n\n")
}

// The playground runs inside arbitrary HTML. Keep the review and its styles outside the editable page.
export function review(title: string, value: string, edits?: string[]) {
  const host = document.createElement("move-review")
  const root = host.attachShadow({ mode: "open" })
  root.innerHTML = `<style>
    :host{all:initial;color-scheme:dark}
    dialog{margin:auto;overflow:auto;box-shadow:0 0 0 1px #ffffff30;width:min(34rem,calc(100vw - 56px));max-height:calc(100dvh - 56px);padding:16px;border:0;border-radius:14px;background:#171717;color:#fafafa;font:14px/1.5 system-ui,sans-serif}
    dialog::backdrop{background:rgb(0 0 0/.35)}
    h2{margin:0;font-size:16px}
    p{margin:4px 0 12px;color:#d4d4d4}
    textarea{display:block;box-sizing:border-box;width:100%;height:min(38dvh,18rem);padding:12px;border:1px solid #444;border-radius:8px;resize:none;background:#0a0a0a;color:inherit;font:13px/1.55 ui-monospace,monospace}
    footer{display:flex;justify-content:flex-end;gap:8px;margin-top:12px}
    button{font:inherit;cursor:pointer;border:1px solid #444;background:transparent;color:inherit;border-radius:8px;padding:0 12px;min-height:44px}
    button:last-child{background:#fafafa;color:#171717}
    button:active{opacity:.8}
    :focus-visible{outline:2px solid #fafafa;outline-offset:2px}
  </style>
  <dialog data-review aria-labelledby="heading" aria-describedby="note">
    <h2 id="heading"></h2>
    <p id="note" role="status"></p>
    <textarea readonly></textarea>
    <footer><button>Close</button><button>Copy for agent</button></footer>
  </dialog>`
  const dialog = root.querySelector("dialog")!
  const note = root.querySelector("p")!
  const field = root.querySelector("textarea")!
  const [close, copy] = root.querySelectorAll("button")
  root.querySelector("h2")!.textContent = title
  field.setAttribute("aria-label", title)
  close!.addEventListener("click", () => dialog.close())
  dialog.addEventListener("close", () => host.remove())
  document.documentElement.append(host)
  function manual() {
    const shortcut = /Mac/.test(navigator.platform) ? "⌘C" : "Ctrl+C"
    note.textContent = matchMedia("(pointer: coarse)").matches
      ? "Couldn’t copy automatically. Use Copy on the selected text."
      : `Couldn’t copy automatically. Press ${shortcut} to copy the selected text.`
    copy!.hidden = true
    field.value = value
    field.focus()
    field.select()
    field.scrollTop = field.scrollHeight
  }
  if (edits) {
    field.value = edits.join("\n\n")
    note.textContent = "Copy these edits with instructions for your coding agent."
    copy!.addEventListener("click", async () => {
      try {
        // The sandboxed playground cannot use the Clipboard API. Copy its selection on the user gesture.
        if (window.origin === "null" && window !== window.top) {
          field.value = value
          field.focus()
          field.select()
          if (!document.execCommand("copy")) return manual()
          field.value = edits.join("\n\n")
          field.setSelectionRange(0, 0)
          field.scrollTop = 0
          copy!.focus()
        } else await navigator.clipboard.writeText(value)
        note.textContent = "Copied. Paste into your coding agent."
      } catch {
        manual()
      }
    })
  }
  dialog.showModal()
  if (edits) {
    field.setSelectionRange(0, 0)
    field.scrollTop = 0
  } else manual()
}
