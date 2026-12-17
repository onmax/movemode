<script setup lang="ts">
// `::movemode-hero`: the headline and the pitch in the default slot, beside the sample page of the playground with
// movemode turned on. `pnpm demo` builds that page, and nuxt.config.ts serves it at /demo.
</script>

<template>
  <section class="mm-hero">
    <div class="mm-hero-copy">
      <slot />

      <div class="mm-hero-links">
        <UButton to="/playground" color="primary" size="lg" trailing-icon="i-lucide-arrow-right">
          Open the playground
        </UButton>
        <UButton to="/guide" color="neutral" variant="outline" size="lg">Read the guide</UButton>
      </div>
    </div>

    <figure class="mm-live">
      <figcaption>A sample page with movemode on. Drag something.</figcaption>
      <!-- Sandboxed like a host's preview of a page it does not trust: the tool gets no origin and no clipboard. -->
      <iframe src="/demo/index.html" title="A sample page you can rearrange" sandbox="allow-scripts" loading="lazy" />
    </figure>
  </section>
</template>

<style scoped>
.mm-hero {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 2.5rem;
  align-items: center;
  width: 100%;
  max-width: 76rem;
  margin-inline: auto;
  padding: 2.5rem 1rem 3.5rem;
}

@media (min-width: 40rem) {
  .mm-hero {
    padding-inline: 1.5rem;
  }
}

@media (min-width: 64rem) {
  .mm-hero {
    grid-template-columns: minmax(0, 5fr) minmax(0, 6fr);
    gap: 3.5rem;
    padding-block: 4.5rem 4rem;
  }
}

.mm-hero-copy > :deep(h1) {
  margin: 0;
  color: var(--ui-text-highlighted);
  font-size: clamp(2.5rem, 6vw, 3.75rem);
  font-weight: 700;
  line-height: 1.05;
  letter-spacing: -0.03em;
  text-wrap: balance;
}

.mm-hero-copy > :deep(p) {
  max-width: 60ch;
  margin-top: 1.25rem;
  color: var(--ui-text-muted);
  font-size: 1.125rem;
  text-wrap: pretty;
}

.mm-hero-links {
  display: flex;
  flex-wrap: wrap;
  gap: 0.75rem;
  margin-top: 1.75rem;
}

/* One frame, drawn like the docs' code frames: a title bar over the page. */
.mm-live {
  overflow: hidden;
  margin: 0;
  border: 1px solid var(--ui-border);
  border-radius: calc(var(--ui-radius) * 2);
  background: var(--ui-bg-muted);
}

.mm-live figcaption {
  padding: 0.5rem 0.75rem;
  border-bottom: 1px solid var(--ui-border);
  color: var(--ui-text-muted);
  font-size: 0.8125rem;
}

.mm-live iframe {
  display: block;
  width: 100%;
  height: min(34rem, 70vh);
  border: 0;
  /* The sample page is light in both color modes. */
  background: #fff;
}
</style>
