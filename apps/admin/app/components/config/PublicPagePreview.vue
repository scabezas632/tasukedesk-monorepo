<script setup lang="ts">
import { computed } from 'vue';
import type { ResolvedWidgetAppearance } from '@tasuke/sdk';

/**
 * A public page in miniature, in a brand (ADR-0163 §4): the satisfaction survey or the form of the missing fields, as a phone shows them. It is drawn here because the API
 * serves the real ones (`apps/api/src/shared/infrastructure/http/public-page.ts`). The drawing is decorative, inert and hidden from assistive technology; a sentence says
 * what it shows.
 */
const props = defineProps<{ page: 'survey' | 'form'; appearance: ResolvedWidgetAppearance; theme: 'light' | 'dark'; logoUrl: string | null; productName: string }>();
const { t } = useI18n();
const sample = (key: string): string => t(`config.brand.preview.sample.${key}`);
const colors = computed(() => props.appearance.colors[props.theme]);
const style = computed(() => ({
  '--p-accent': colors.value.accent,
  '--p-accent-ink': colors.value.accentInk,
  '--p-ink': colors.value.ink,
  '--p-surface': colors.value.surface,
  '--p-edge': colors.value.edge,
  '--p-header': colors.value.headerBackground,
  '--p-header-ink': colors.value.headerInk,
  '--p-radius': `${props.appearance.radius}px`,
}));
const summary = computed(() =>
  t('config.brand.preview.summary', {
    page: t(`config.brand.preview.surface.${props.page}`).toLowerCase(),
    theme: t(`config.widget.colors.${props.theme}`).toLowerCase(),
    header: colors.value.headerBackground,
    accent: colors.value.accent,
    radius: props.appearance.radius,
  }),
);
const RATINGS = [1, 2, 3, 4, 5] as const;
const CHOSEN = 4;
</script>

<template>
  <div>
    <p
      class="sr-only"
      data-part="preview-summary"
    >
      {{ summary }}
    </p>
    <div
      class="p"
      data-part="page-drawing"
      :data-page="page"
      :style="style"
      aria-hidden="true"
      inert
    >
      <div class="p-head">
        <img
          v-if="logoUrl"
          class="p-head__logo"
          :src="logoUrl"
          alt=""
        >
        <span>{{ productName }}</span>
      </div>
      <div class="p-body">
        <strong class="p-title">{{ sample(`${page}Title`) }}</strong>
        <span class="p-muted">{{ sample('ticket') }}</span>
        <template v-if="page === 'survey'">
          <span class="p-ratings">
            <span
              v-for="rating in RATINGS"
              :key="rating"
              class="p-rating"
              :class="{ 'p-rating--chosen': rating === CHOSEN }"
            >{{ rating }}</span>
          </span>
          <span class="p-label">{{ sample('comment') }}</span>
          <span class="p-field p-field--tall" />
        </template>
        <template v-else>
          <span class="p-label">{{ sample('invoice') }} <span class="p-mark">{{ sample('required') }}</span></span>
          <span class="p-field" />
          <span class="p-label">{{ sample('copy') }} <span class="p-mark">{{ sample('required') }}</span></span>
          <span class="p-field p-field--file"><span class="p-pick">{{ sample('choose') }}</span></span>
        </template>
        <span class="p-send">{{ sample(page === 'survey' ? 'sendRating' : 'send') }}</span>
      </div>
    </div>
  </div>
</template>

<style scoped>
/* The page in miniature: its own palette, never the panel's, so the admin sees the customer's colours. */
.p {
  --p-tint: color-mix(in srgb, var(--p-accent) 10%, var(--p-surface));

  width: 100%;
  max-width: 20rem;
  min-height: 26rem;
  margin-inline: auto;
  overflow: hidden;
  font-family: system-ui, sans-serif;
  font-size: 0.8125rem;
  line-height: 1.45;
  color: var(--p-ink);
  background: var(--p-surface);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-md);
  user-select: none;
}

.p-head {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  padding: 0.75rem 1rem;
  font-weight: 600;
  overflow-wrap: anywhere;
  color: var(--p-header-ink);
  background: var(--p-header);
}

.p-head__logo {
  display: block;
  max-width: 8rem;
  max-height: 1.5rem;
  object-fit: contain;
}

.p-body {
  display: grid;
  gap: 0.5rem;
  padding: 1rem;
}

.p-title {
  font-size: 1.125rem;
  line-height: 1.25;
}

.p-muted {
  color: color-mix(in srgb, var(--p-ink) 68%, var(--p-surface));
}

.p-ratings {
  display: flex;
  flex-wrap: wrap;
  gap: 0.375rem;
  margin-block: 0.5rem;
}

.p-rating {
  display: grid;
  place-items: center;
  width: 2.5rem;
  height: 2.5rem;
  border: 1px solid var(--p-edge);
  border-radius: var(--p-radius);
}

.p-rating--chosen {
  font-weight: 600;
  background: var(--p-tint);
  border-color: var(--p-accent);
}

.p-label {
  margin-top: 0.375rem;
  font-weight: 600;
}

.p-mark {
  padding: 0.0625rem 0.375rem;
  font-size: 0.6875rem;
  background: var(--p-tint);
  border-radius: 1rem;
}

.p-field {
  display: flex;
  align-items: center;
  min-height: 2.5rem;
  padding: 0.375rem 0.5rem;
  border: 1px solid var(--p-edge);
  border-radius: var(--p-radius);
}

.p-field--tall {
  min-height: 4.5rem;
}

.p-field--file {
  border-style: dashed;
}

.p-pick {
  padding: 0.25rem 0.625rem;
  color: var(--p-accent);
  border: 1px solid var(--p-accent);
  border-radius: var(--p-radius);
}

.p-send {
  padding: 0.625rem 1rem;
  margin-top: 0.5rem;
  font-weight: 600;
  text-align: center;
  color: var(--p-accent-ink);
  background: var(--p-accent);
  border-radius: var(--p-radius);
}
</style>
