<script setup lang="ts">
import { computed } from 'vue';
import type { ResolvedWidgetAppearance } from '@tasuke/sdk';

/**
 * ADR-0182 §1, ADR-0186: the page of a course of the portal of the academy in miniature, with the three things that its highlight marks: the bar, the button that goes on and the step the customer is
 * in. Without a highlight they are in the ink of the header, as in the portal (`packages/widget/src/elements/academy-course-page.ts`). It is decorative, inert and hidden from assistive technology: a
 * sentence says what it shows.
 */
const props = defineProps<{ appearance: ResolvedWidgetAppearance; theme: 'light' | 'dark'; productName: string }>();
const { t } = useI18n();
const colors = computed(() => props.appearance.colors[props.theme]);
const style = computed(() => ({
  '--c-header': colors.value.headerBackground,
  '--c-header-ink': colors.value.headerInk,
  '--c-highlight': colors.value.highlight ?? colors.value.headerInk,
  '--c-on-highlight': colors.value.highlightInk ?? colors.value.headerBackground,
  '--c-ink': colors.value.ink,
  '--c-surface': colors.value.surface,
  // In the list, on the surface: without a highlight, the ink of the page.
  '--c-mark': colors.value.highlight ?? colors.value.ink,
  '--c-on-mark': colors.value.highlightInk ?? colors.value.surface,
  // The green of what is done (`--_done` in `packages/widget/src/theme/theme.ts`).
  '--c-done': `color-mix(in srgb, #228a4c 80%, ${colors.value.ink})`,
  '--c-radius': `${props.appearance.radius}px`,
}));
const summary = computed(() =>
  t(`config.brand.preview.academy.${colors.value.highlight === undefined ? 'summaryWithout' : 'summary'}`, {
    theme: t(`config.widget.colors.${props.theme}`).toLowerCase(),
    header: colors.value.headerBackground,
    highlight: colors.value.highlight ?? '',
  }),
);
const STEPS = ['first', 'second', 'third', 'fourth'] as const;
/** The place of the step the customer is in. */
const CURRENT = 2;
</script>

<template>
  <div>
    <p class="sr-only">
      {{ summary }}
    </p>
    <div
      class="cover"
      data-part="academy-drawing"
      :data-theme="theme"
      :style="style"
      aria-hidden="true"
      inert
    >
      <span class="cover__band">
        <span class="cover__name">{{ productName }}</span>
        <strong class="cover__title">{{ t('config.brand.preview.academy.course') }}</strong>
        <span class="cover__bar" />
        <span class="cover__about">{{ t('config.brand.preview.academy.about') }}</span>
        <span class="cover__go">{{ t('config.brand.preview.academy.go') }}</span>
      </span>
      <span class="cover__steps">
        <span
          v-for="(step, index) in STEPS"
          :key="step"
          class="cover__step"
          :class="{ 'cover__step--done': index < CURRENT, 'cover__step--current': index === CURRENT }"
        >
          <span class="cover__mark">{{ index < CURRENT ? '✓' : index + 1 }}</span>
          {{ t(`config.brand.preview.academy.${step}`) }}
        </span>
      </span>
    </div>
  </div>
</template>

<style scoped>
/* Its own palette, never the panel's, so the admin sees the customer's colours. */
.cover {
  display: grid;
  max-width: 24rem;
  margin-inline: auto;
  overflow: hidden;
  overflow-wrap: anywhere;
  font-family: 'Plus Jakarta Sans', system-ui, sans-serif;
  font-size: 0.875rem;
  line-height: 1.35;
  color: var(--c-ink);
  background: color-mix(in srgb, var(--c-ink) 12%, var(--c-surface));
  border: 1px solid var(--color-line);
  border-radius: var(--radius-md);
  user-select: none;
}

.cover__band {
  display: grid;
  gap: 0.25em;
  padding: 1.25em 1.5em 1.5em;
  color: var(--c-header-ink);
  background: var(--c-header);
}

.cover__name {
  margin-block-end: 1.25em;
  font-weight: 700;
}

.cover__title {
  font-size: 1.625em;
  font-weight: 800;
  line-height: 1.1;
  letter-spacing: -0.02em;
}

/* Two of the four steps are done. */
.cover__bar {
  block-size: 0.5em;
  margin-block: 0.875em 0.25em;
  background: linear-gradient(to right, var(--c-highlight) 50%, color-mix(in srgb, var(--c-header-ink) 26%, var(--c-header)) 50%);
  border-radius: 1em;
}

.cover__go {
  justify-self: start;
  margin-block-start: 0.75em;
  padding: 0.75em 1.25em;
  font-weight: 700;
  color: var(--c-on-highlight);
  background: var(--c-highlight);
  border-radius: calc(var(--c-radius) * 1.2);
}

.cover__steps {
  display: grid;
  margin: 1em 1.5em 1.5em;
  overflow: hidden;
  background: var(--c-surface);
  border: 1px solid color-mix(in srgb, var(--c-ink) 35%, var(--c-surface));
  border-radius: calc(var(--c-radius) * 1.6);
}

.cover__step {
  display: grid;
  grid-template-columns: 2em minmax(0, 1fr);
  align-items: center;
  gap: 0.75em;
  padding: 0.5em 0.875em;
}

.cover__step + .cover__step {
  border-block-start: 1px solid color-mix(in srgb, var(--c-ink) 35%, var(--c-surface));
}

.cover__step--current {
  font-weight: 800;
  background: color-mix(in srgb, var(--c-mark) 18%, var(--c-surface));
}

.cover__mark {
  display: grid;
  place-items: center;
  block-size: 2em;
  font-size: 0.875em;
  font-weight: 800;
  border: 2px solid currentColor;
  border-radius: 50%;
}

.cover__step--done .cover__mark {
  color: var(--c-surface);
  background: var(--c-done);
  border-color: transparent;
}

.cover__step--current .cover__mark {
  color: var(--c-on-mark);
  background: var(--c-mark);
  border-color: var(--c-ink);
}
</style>
