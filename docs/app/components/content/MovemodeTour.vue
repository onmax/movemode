<template>
  <div class="tour">
    <slot />
  </div>
</template>

<style scoped>
.tour {
  max-width: 56rem;
  margin: 0 auto;
  padding: 0 1.25rem 5rem;
  color: var(--ui-text-muted);
  line-height: 1.6;
  text-wrap: pretty;
}
.tour :deep(h2) {
  border-top: 1px solid var(--ui-border);
  padding-top: clamp(2rem, 5vw, 3.5rem);
  margin: 0 0 1rem;
  font-size: clamp(1.6rem, 4vw, 2.25rem);
  letter-spacing: -0.045em;
  line-height: 1.15;
  text-wrap: balance;
  color: var(--ui-text-highlighted);
  font-weight: 650;
}
.tour :deep(ol),
.tour :deep(ul) {
  padding: 0;
  list-style: none;
  display: grid;
  gap: 1.5rem;
  margin: 1.5rem 0 2rem;
}
.tour :deep(ol),
.tour :deep(figure) {
  margin-bottom: clamp(2.5rem, 6vw, 4rem);
}
.tour :deep(ol li::before) {
  content: counter(list-item, decimal-leading-zero);
  display: block;
  font: 500 0.85rem/1.5 var(--font-mono, monospace);
  font-variant-numeric: tabular-nums;
  margin-bottom: 0.5rem;
}
.tour :deep(li strong:first-child) {
  display: block;
  color: var(--ui-text-highlighted);
  margin-bottom: 0.2rem;
}
.tour :deep(p) {
  max-width: 65ch;
}
.tour :deep(p:last-child a) {
  color: var(--ui-text-highlighted);
  font-weight: 550;
  text-decoration: underline;
  text-underline-offset: 0.25em;
}
.tour :deep(p:last-child a:hover) {
  text-decoration-thickness: 2px;
}
@media (min-width: 44rem) {
  .tour :deep(ol) {
    grid-template-columns: repeat(3, 1fr);
  }
  .tour :deep(ul) {
    grid-template-columns: repeat(2, 1fr);
    column-gap: 3rem;
  }
}
</style>
