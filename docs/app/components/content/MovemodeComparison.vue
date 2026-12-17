<script setup lang="ts">
import { ref } from "vue"

defineProps<{ before: string; after: string }>()
const moved = ref(true)
const actions = ["Start free", "See a sample report"]
</script>

<template>
  <figure class="comparison">
    <div class="preview">
      <div class="switch">
        <button
          v-for="state in [false, true]"
          :key="String(state)"
          type="button"
          :aria-pressed="moved === state"
          @click="moved = state"
        >
          {{ state ? after : before }}
        </button>
      </div>
      <TransitionGroup tag="div" name="swap" class="buttons" aria-live="polite">
        <span
          v-for="label in moved ? actions.toReversed() : actions"
          :key="label"
          :class="{ sample: label === actions[1] }"
          >{{ label }}</span
        >
      </TransitionGroup>
    </div>
    <figcaption>
      <Icon name="lucide:terminal" aria-hidden="true" />
      <div>
        <strong>Moved:</strong> <mark :class="{ active: moved }">now 1st of 2</mark> in div "Start free See a sample
        report" <code>body &gt; div &gt; main &gt; section:nth-of-type(1) &gt; div &gt; div</code> (flex row), before a
        "Start free". <mark :class="{ active: !moved }">Was 2nd of 2</mark>, after a "Start free".
        <div><strong>Box:</strong> 163×36 at 251,424 → 163×36 at 148,424 (page px, 1280px wide viewport)</div>
      </div>
    </figcaption>
  </figure>
</template>

<style scoped>
.comparison {
  --accent: oklch(0.61 0.21 255);
  margin: 1.5rem 0 0;
  overflow: hidden;
  border: 1px solid var(--ui-border-accented);
  border-radius: 1rem;
}
.preview {
  background: radial-gradient(circle, var(--ui-border-accented) 1px, transparent 1px) center / 18px 18px;
  padding: 1.25rem 0 3rem;
}
.switch,
.buttons {
  display: flex;
  align-items: center;
  justify-content: center;
}
.switch {
  width: fit-content;
  margin: 0 auto 2.5rem;
  padding: 3px;
  border: 1px solid var(--ui-border);
  border-radius: 0.65rem;
  background: var(--ui-bg);
}
button {
  padding: 0.45rem 1rem;
  font-size: 0.875rem;
  font-weight: 550;
  border-radius: 0.45rem;
  cursor: pointer;
}
button:hover {
  background: var(--ui-bg-muted);
}
button[aria-pressed="true"],
.buttons span:not(.sample) {
  color: var(--ui-bg);
  background: var(--ui-text-highlighted);
}
.buttons {
  gap: 0.8rem;
  pointer-events: none;
  user-select: none;
}
.buttons span {
  font-size: clamp(0.75rem, 3.3vw, 0.9rem);
  font-weight: 500;
  padding: 0.55rem clamp(0.45rem, 2.4vw, 1rem);
  border: 1px solid var(--ui-border-accented);
  border-radius: 0.5rem;
  background: var(--ui-bg);
  color: var(--ui-text-highlighted);
}
.sample {
  outline: 2px solid var(--accent);
  outline-offset: 3px;
}
figcaption {
  display: flex;
  align-items: baseline;
  gap: 0.75rem;
  background: var(--ui-bg-muted);
  padding: 1.25rem;
  border-top: 1px solid var(--ui-border);
  font: 0.83rem/1.7 var(--font-mono, monospace);
  overflow-wrap: anywhere;
}
figcaption span {
  flex-shrink: 0;
  align-self: flex-start;
  margin-top: 0.25rem;
}
mark {
  color: inherit;
  background: transparent;
}
.active {
  background: color-mix(in oklab, var(--accent) 18%, transparent);
  color: var(--ui-text-highlighted);
}
@media (prefers-reduced-motion: no-preference) {
  .swap-move {
    transition: transform 300ms cubic-bezier(0.22, 1, 0.36, 1);
  }
}
</style>
