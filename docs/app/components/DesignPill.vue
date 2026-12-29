<script setup lang="ts">
import { PagePill } from "@vite-hub/ui"
import { onBeforeUnmount, onMounted, ref } from "vue"
import type { MoveState, MoveTool } from "../../../src/index.ts"

const props = defineProps<{ tool: MoveTool; state: MoveState; active: boolean }>()
const emit = defineEmits<{ toggle: [] }>()
const toggle = ref<HTMLButtonElement>()
const confirm = ref<HTMLDialogElement>()
const mac = /Mac|iPhone|iPad/.test(navigator.platform)

function onKey(event: KeyboardEvent) {
  if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || event.key.toLowerCase() !== "d")
    return
  const from = event.composedPath()[0]
  if (from instanceof HTMLElement && (from.isContentEditable || from.matches("input, textarea, select"))) return
  if (document.querySelector(":modal") || (from instanceof Element && from.closest(":modal"))) return
  event.preventDefault()
  emit("toggle")
}

// The editor leaves keys on controls outside the canvas to their host.
function onHistoryKey(event: KeyboardEvent) {
  if (!props.active || !(event.metaKey || event.ctrlKey) || !/^[yz]$/i.test(event.key)) return
  event.preventDefault()
  if (event.key.toLowerCase() === "z" && !event.shiftKey) props.tool.undo()
  else props.tool.redo()
}

onMounted(() => window.addEventListener("keydown", onKey))
onBeforeUnmount(() => window.removeEventListener("keydown", onKey))
</script>

<template>
  <PagePill class="mm-pill" label="movemode" @keydown="onHistoryKey">
    <button
      ref="toggle"
      type="button"
      title="Design (D)"
      aria-keyshortcuts="D"
      :aria-pressed="active"
      @click="emit('toggle')"
    >
      <Icon name="lucide:pen-tool" />Design
    </button>
    <template v-if="active" #tab>
      <button
        type="button"
        aria-label="Undo"
        :title="mac ? 'Undo (⌘Z)' : 'Undo (Ctrl Z)'"
        :disabled="!state.undo"
        @click="tool.undo()"
      >
        <Icon name="lucide:undo-2" />
      </button>
      <button
        type="button"
        aria-label="Redo"
        :title="mac ? 'Redo (⇧⌘Z)' : 'Redo (Ctrl Y)'"
        :disabled="!state.redo"
        @click="tool.redo()"
      >
        <Icon name="lucide:redo-2" />
      </button>
      <button
        type="button"
        aria-label="Reset"
        title="Put everything back"
        :disabled="!state.changed"
        @click="confirm?.showModal()"
      >
        <Icon name="lucide:rotate-ccw" />
      </button>
    </template>
  </PagePill>
  <dialog
    ref="confirm"
    role="alertdialog"
    aria-labelledby="reset-title"
    aria-describedby="reset-note"
    @close="!state.changed && toggle?.focus()"
  >
    <h2 id="reset-title">Reset all changes?</h2>
    <p id="reset-note">This undoes every edit on the page.</p>
    <form method="dialog">
      <button autofocus>Cancel</button>
      <button @click="tool.reset()">Reset</button>
    </form>
  </dialog>
</template>

<style>
@import "@vite-hub/ui/styles/core.css";
</style>

<style scoped>
.mm-pill {
  top: calc(var(--ui-header-height, 3.5rem) + 12px);
  bottom: auto;
}
.mm-pill :deep([data-slot="page-pill-tab"]) {
  top: calc(100% + 1px);
  bottom: auto;
  border-top: 0;
  border-bottom: inherit;
  border-radius: 0 0 8px 8px;
}
dialog {
  margin: auto;
  width: min(300px, 100vw - 16px);
  padding: 1rem;
  border-radius: 12px;
  background: #171717;
  color: #fafafa;
  font-size: 13px;
}
h2 {
  font-weight: 600;
}
p {
  margin: 4px 0 12px;
  color: #a3a3a3;
}
form {
  display: flex;
  justify-content: flex-end;
  gap: 6px;
}
form button {
  padding: 0 12px;
  cursor: pointer;
  touch-action: manipulation;
  min-height: 32px;
  border: 1px solid #ffffff1f;
  border-radius: 8px;
}
form button:last-child {
  background: #fafafa;
  color: #0a0a0a;
}
@media (pointer: coarse) {
  .mm-pill > button {
    min-width: 136px;
  }
  form button {
    min-height: 44px;
  }
}
</style>
