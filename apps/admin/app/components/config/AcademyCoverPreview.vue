<script setup lang="ts">
import { computed } from 'vue';
import type { ResolvedWidgetAppearance } from '@tasuke/sdk';

/**
 * ADR-0182 §1: the cover of the portal of the academy in miniature, with the three things that its highlight marks: the bar, the step the customer is in and the button that goes on. Without a
 * highlight they are in the ink of the header, as in the portal (`packages/widget/src/elements/academy-cover.ts`). It is decorative, inert and hidden from assistive technology: a sentence says
 * what it shows.
 */
const props = defineProps<{ appearance: ResolvedWidgetAppearance; theme: 'light' | 'dark'; productName: string }>();
const { t } = useI18n();
const colors = computed(() => props.appearance.colors[props.theme]);
const style = computed(() => ({
  '--c-header': colors.value.headerBackground,
  '--c-header-ink': colors.value.headerInk,
  '--c-highlight': colors.value.highlight ?? colors.value.headerInk,
  '--c-on-highlight': colors.value.highlightInk ?? colors.value.headerBackground,
  // The ground of the step they are in, darker under a light ink and lighter under a dark one, as the portal works it out (`--_header-current` in `packages/widget/src/theme/theme.ts`).
  '--c-current': 'color-mix(in srgb, oklch(from var(--c-header-ink) calc((0.6 - l) * 1000) 0 0) 26%, var(--c-header))',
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
      <span class="cover__name">{{ productName }}</span>
      <span class="cover__about">{{ t('config.brand.preview.academy.about') }}</span>
      <strong class="cover__title">{{ t('config.brand.preview.academy.course') }}</strong>
      <span class="cover__bar" />
      <span
        v-for="(step, index) in STEPS"
        :key="step"
        class="cover__step"
        :class="{ 'cover__step--done': index < CURRENT, 'cover__step--current': index === CURRENT }"
      >
        <span class="cover__mark">{{ index < CURRENT ? '✓' : index + 1 }}</span>
        {{ t(`config.brand.preview.academy.${step}`) }}
      </span>
      <span class="cover__go">
        {{ t('config.brand.preview.academy.go', { step: t('config.brand.preview.academy.third') }) }}
      </span>
    </div>
  </div>
</template>

<style scoped>
/* Its own palette, never the panel's, so the admin sees the customer's colours. */
.cover {
  display: grid;
  gap: 0.25em;
  max-width: 24rem;
  margin-inline: auto;
  padding: 1.75em 1.5em 2em;
  overflow-wrap: anywhere;
  font-family: 'Plus Jakarta Sans', system-ui, sans-serif;
  font-size: 0.875rem;
  line-height: 1.35;
  color: var(--c-header-ink);
  background: var(--c-header);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-md);
  user-select: none;
}

.cover__name {
  margin-block-end: 1.75em;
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
  margin-block: 0.875em 0.75em;
  background: linear-gradient(to right, var(--c-highlight) 50%, color-mix(in srgb, var(--c-header-ink) 26%, var(--c-header)) 50%);
  border-radius: 1em;
}

.cover__step {
  display: grid;
  grid-template-columns: 2em minmax(0, 1fr);
  align-items: center;
  gap: 0.75em;
  margin-inline: -0.5em;
  padding: 0.375em 0.5em;
  border-radius: calc(var(--c-radius) * 1.2);
}

.cover__step--current {
  font-weight: 800;
  background: var(--c-current);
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
  background: color-mix(in srgb, var(--c-header-ink) 22%, var(--c-header));
  border-color: transparent;
}

.cover__step--current .cover__mark {
  color: var(--c-on-highlight);
  background: var(--c-highlight);
  border-color: var(--c-highlight);
}

.cover__go {
  margin-block-start: 1em;
  padding: 0.875em 1em;
  font-weight: 700;
  text-align: center;
  color: var(--c-on-highlight);
  background: var(--c-highlight);
  border-radius: calc(var(--c-radius) * 1.2);
}
</style>
