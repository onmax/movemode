<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from "vue"
import { createMoveTool, createTargets, MOVE_CSS, type MoveState, type MoveTool } from "../../../../src/index.ts"
import { message, review } from "../../../../demo/review.ts"
import { watchChanges } from "../../../../demo/watch.ts"
import DesignPill from "../DesignPill.vue"
import copy from "../../home.json"

const canvas = ref<HTMLElement>()
const overlay = ref<HTMLElement>()
const demo = ref(true)
const edits = ref<string[]>([])
const feedback = ref("")
const managers = ["npm", "pnpm", "yarn", "bun"]
const manager = ref("pnpm")
const command = computed(() =>
  manager.value === "agent" ? copy.prompt : `${manager.value} ${manager.value === "npm" ? "install" : "add"} movemode`,
)
let tool: MoveTool
let watched: ReturnType<typeof watchChanges>
const active = ref(false)
const state = shallowRef<MoveState>()
const announcement = ref("")
let feedbackTimer: ReturnType<typeof setTimeout>

function setDesign(on: boolean) {
  active.value = on
  if (on) tool.start()
  else tool.stop()
}

async function write(value: string, key: string) {
  try {
    await navigator.clipboard.writeText(value)
    feedback.value = value
  } catch {
    feedback.value = ""
    review(key === "changes" ? copy.changes : manager.value === "agent" ? copy.agent : copy.install, value)
  }
  clearTimeout(feedbackTimer)
  feedbackTimer = setTimeout(() => (feedback.value = ""), 2000)
}

function reviewChanges() {
  const list = watched.read()
  if (list.length) review(copy.changes, message(list), list)
}

function copyChanges() {
  const list = watched.read()
  if (list.length) write(message(list), "changes")
}

// Release the editor's Tab and arrow keys when a control outside the demo gets focus.
function onFocus(event: FocusEvent) {
  if (!event.composedPath().includes(canvas.value!)) tool.select(null)
}

onMounted(() => {
  const shadow = overlay.value!.attachShadow({ mode: "open" })
  const style = document.createElement("style")
  style.textContent =
    MOVE_CSS +
    `
    .mv,.mv-surface{position:absolute}
    .mv-tag{display:none}
    .mv-surface{touch-action:pan-y pinch-zoom}
    .mv-fx>*{z-index:2147483100}
    .mv-bar,.mv-field{z-index:2147483101}
    .mv-hover{background:color-mix(in oklab,var(--hi) 6%,transparent)}
  `
  const layer = document.createElement("div")
  shadow.append(style, layer)
  const { pathOf, labelOf } = createTargets()
  watched = watchChanges(
    () => tool.changes(),
    (list) => (edits.value = list),
  )
  tool = createMoveTool({
    layer,
    pathOf: (el) => pathOf(el),
    labelOf,
    isPage: (el) => canvas.value!.contains(el) && el.matches("[data-move], .mm-copy > h1, .mm-copy > p"),
    activate(el, event) {
      if (!event.ctrlKey && !event.metaKey) return false
      const control = el.closest<HTMLElement>("a,button")
      if (!control) return false
      control.click()
      return true
    },
    onLeave: () => setDesign(false),
    say: (text) => (announcement.value = text),
    onChange(next) {
      state.value = next
      watched.onChange(next)
    },
  })
  setDesign(true)
  document.addEventListener("focusin", onFocus)
})
onBeforeUnmount(() => {
  clearTimeout(feedbackTimer)
  document.removeEventListener("focusin", onFocus)
  tool.stop()
  watched.stop()
})
</script>

<template>
  <section
    ref="canvas"
    class="mm-canvas"
    @pointermove.once="demo = false"
    @pointerdown.capture="demo = false"
    @focusin="demo = false"
  >
    <div class="mm-copy">
      <slot />
      <div class="mm-row" :class="{ 'mm-demo': demo }">
        <a class="mm-primary" data-move href="/playground">{{ copy.playground }}<Icon name="lucide:arrow-right" /></a>
        <a data-move href="/guide">{{ copy.guide }}</a>
        <div v-if="demo" class="mm-box" aria-hidden="true">
          <i v-for="corner in 4" :key="corner" />
          <svg width="28" height="32" viewBox="0 0 28 32" fill="currentColor">
            <path d="M2 2 25 18 14 19 9 29Z" stroke="white" stroke-width="2" stroke-linejoin="round" />
          </svg>
        </div>
      </div>
      <div class="mm-install">
        <div class="mm-tabs" role="group" :aria-label="copy.packageManager">
          <button
            v-for="name in [...managers, 'agent']"
            :key="name"
            data-move
            type="button"
            :aria-pressed="manager === name"
            @click="manager = name"
          >
            {{ name === "agent" ? copy.agent : name }}
          </button>
        </div>
        <div class="mm-command">
          <button
            data-move
            type="button"
            :aria-label="manager === 'agent' ? copy.copyPrompt : copy.copyInstall"
            @click="write(command, 'install')"
          >
            <code>{{ command }}</code>
            <Icon :name="feedback === command ? 'lucide:check' : 'lucide:copy'" />
          </button>
        </div>
      </div>
      <div class="mm-hint"><Icon name="lucide:mouse-pointer-2" />{{ active ? copy.hint : copy.inactiveHint }}</div>
    </div>
    <div ref="overlay" class="mm-overlay" />
    <Teleport to="body">
      <DesignPill v-if="state" :tool="tool" :state="state" :active="active" @toggle="setDesign(!active)" />
      <div class="sr-only" role="status">{{ announcement }}</div>
      <div v-if="edits.length" class="mm-dock">
        <button type="button" aria-haspopup="dialog" @click="reviewChanges">
          {{ copy.changes }} <span>({{ edits.length }})</span>
        </button>
        <button type="button" @click="copyChanges">
          {{ feedback === message(edits) ? copy.copied : copy.copyChanges }}
        </button>
      </div>
      <div role="status" class="sr-only">{{ feedback ? copy.copied : "" }}</div>
    </Teleport>
  </section>
</template>

<style scoped>
.mm-canvas {
  position: relative;
  display: grid;
  place-items: center;
  min-height: min(42rem, calc(100svh - 9rem));
  padding: max(6rem, 6vh) 1rem 4rem;
  --blue: oklch(0.61 0.21 255);
}
.mm-canvas::before {
  content: "";
  position: absolute;
  inset: 0;
  background: radial-gradient(circle, color-mix(in oklab, var(--ui-text) 17%, transparent) 0.8px, transparent 1px)
    center / 22px 22px;
  mask-image: radial-gradient(ellipse, black, transparent 76%);
  pointer-events: none;
}
.mm-overlay {
  --hi: var(--blue);
  --hi-fill: oklch(0.52 0.2 255);
  --sf: var(--ui-bg);
  --ink: var(--ui-text-highlighted);
  --float: 0 0 0 1px var(--ui-border), 0 4px 16px #0002;
  position: absolute;
  inset: 0;
  z-index: 20;
  pointer-events: none;
}
.mm-copy {
  position: relative;
  display: flex;
  align-items: center;
  flex-direction: column;
  width: min(100%, 53rem);
  text-align: center;
}
.mm-copy :deep(h1) {
  margin: 0;
  font-size: clamp(2.25rem, 6.3vw, 4.7rem);
  font-weight: 700;
  letter-spacing: -0.06em;
  line-height: 1;
  text-wrap: balance;
  color: var(--ui-text-highlighted);
}
.mm-copy :deep(p) {
  margin: 1.35rem 0 0;
  font-size: clamp(1rem, 1.6vw, 1.3rem);
  max-width: 44ch;
  line-height: 1.5;
  text-wrap: balance;
  color: var(--ui-text-muted);
}
.mm-row,
.mm-tabs,
.mm-dock,
.mm-hint,
.mm-command button,
.mm-tabs button,
.mm-dock button {
  display: flex;
  align-items: center;
}
.mm-row {
  position: relative;
  gap: 0.65rem;
  margin: 2.1rem 0 3.2rem;
  flex-wrap: wrap;
  justify-content: center;
}
.mm-row a {
  display: inline-flex;
  align-items: center;
  gap: 0.45rem;
  color: var(--ui-text-highlighted);
  background: var(--ui-bg);
  padding: 0.7rem 1rem;
  border-radius: 0.65rem;
  border: 1px solid var(--ui-border-accented);
  font-size: 0.94rem;
  font-weight: 550;
  line-height: 1.35;
  text-decoration: none;
}
.mm-row a.mm-primary {
  color: var(--ui-bg);
  background: var(--ui-text-highlighted);
  border-color: transparent;
}
.mm-install {
  width: min(100%, 27rem);
  min-width: 0;
}
.mm-tabs {
  gap: 0.2rem;
  margin-bottom: 0.45rem;
  flex-wrap: wrap;
}
.mm-tabs button,
.mm-dock button {
  gap: 0.35rem;
  padding: 0.45rem 0.6rem;
  border-radius: 0.45rem;
  font-size: 0.83rem;
  color: var(--ui-text-muted);
  cursor: pointer;
}
.mm-tabs [aria-pressed="true"],
.mm-dock button:hover {
  background: var(--ui-bg-accented);
  color: var(--ui-text-highlighted);
}
.mm-command button {
  justify-content: space-between;
  gap: 0.75rem;
  text-align: left;
  width: 100%;
  border: 1px solid var(--ui-border-accented);
  border-radius: 0.7rem;
  background: var(--ui-bg);
  padding: 0.9rem 1rem;
  cursor: copy;
}
.mm-command code {
  padding: 0;
  background: transparent;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  font-size: 0.875rem;
  white-space: normal;
  overflow-wrap: anywhere;
}
.mm-command span,
.mm-hint span {
  flex-shrink: 0;
}
.mm-hint {
  margin-top: 1.75rem;
  color: var(--ui-text-muted);
  font-size: 0.85rem;
  gap: 0.45rem;
}
.mm-dock {
  position: fixed;
  bottom: max(1.5rem, env(safe-area-inset-bottom));
  left: 50%;
  translate: -50% 0;
  z-index: 2147483200;
  gap: 0.25rem;
  padding: 0.32rem;
  border-radius: 1rem;
  background: var(--ui-bg);
  box-shadow:
    0 0 0 1px var(--ui-border-accented),
    0 5px 20px #0002;
  white-space: nowrap;
}
.mm-dock button:last-child:hover {
  opacity: 0.85;
}
.mm-dock button:last-child {
  color: var(--ui-bg);
  background: var(--ui-text-highlighted);
  border-radius: 0.7rem;
}
.mm-dock button span {
  font-variant-numeric: tabular-nums;
}
.mm-box {
  position: absolute;
  inset: -9px;
  pointer-events: none;
  color: var(--blue);
  border: 1.5px solid;
  background: color-mix(in oklab, currentColor 7%, transparent);
}
.mm-box i {
  position: absolute;
  width: 7px;
  height: 7px;
  background: var(--ui-bg);
  border: 1px solid;
  translate: -50% -50%;
  left: 0;
  top: 0;
}
.mm-box i:nth-child(even) {
  left: 100%;
}
.mm-box i:nth-child(n + 3) {
  top: 100%;
}
.mm-box svg {
  position: absolute;
  left: 100%;
  top: 100%;
  filter: drop-shadow(0 2px 3px #0003);
  transform: translate(-5px, -5px);
}
@media (pointer: coarse) {
  .mm-dock button,
  .mm-tabs button {
    min-height: 44px;
  }
  .mm-canvas {
    padding-top: max(8rem, 6vh);
  }
}
@media (max-width: 430px) {
  .mm-row a {
    font-size: 0.82rem;
    padding: 0.7rem 0.65rem;
  }
  .mm-tabs button {
    font-size: 0.78rem;
    padding: 0.5rem 0.35rem;
  }
  .mm-copy :deep(p) {
    font-size: 1rem;
  }
  .mm-box svg {
    width: 21px;
  }
  .mm-hint {
    font-size: 0.78rem;
  }
}
@media (prefers-reduced-motion: no-preference) and (hover: hover) {
  .mm-demo {
    animation: slide 4.5s cubic-bezier(0.25, 0.72, 0.24, 1) 0.45s both;
  }
  .mm-box {
    animation: box 4.5s ease 0.45s both;
  }
  .mm-box svg {
    animation: cursor 4.5s ease 0.45s both;
  }
}
@keyframes slide {
  0%,
  38%,
  92%,
  100% {
    transform: none;
  }
  57%,
  76% {
    transform: translate(min(10vw, 6rem), 1.35rem);
  }
}
@keyframes box {
  0%,
  9% {
    opacity: 0;
    width: 0;
    height: 0;
  }
  10% {
    opacity: 1;
  }
  30%,
  86% {
    opacity: 1;
    width: calc(100% + 18px);
    height: calc(100% + 18px);
  }
  92%,
  100% {
    opacity: 1;
    width: calc(100% + 18px);
    height: calc(100% + 18px);
  }
}
@keyframes cursor {
  0% {
    transform: translate(-50px, -30px);
  }
  10%,
  30% {
    transform: none;
  }
  38%,
  80% {
    transform: translate(-48px, -32px);
  }
  100% {
    transform: translate(-5px, -5px);
  }
}
</style>
