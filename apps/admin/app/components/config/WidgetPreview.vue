<script setup lang="ts">
import { computed, ref } from 'vue';
import type { ResolvedWidgetAppearance } from '@tasuke/sdk';
import UiTabs from '../ui/UiTabs.vue';

/**
 * The live preview of the product «Widget» page (ADR-0107 §17): the B′ widget in miniature, drawn here because the panel cannot import the widget. It paints the
 * appearance it is given (the draft resolved over the organization, so unsaved changes show) in one theme: the header colours, the radius, the font, the logo and
 * the variant (case cards or chat bubbles; in chat no mark sits beside Support's bubbles, a user decision of 2026-11-12). The header's mark follows the widget
 * (ADR-0107 point 21): the product's logo, else the Tasuke mark (the widget's speech-bubble icon, `packages/widget/src/elements/icons.ts`) beside the product's
 * name while the brand layer is on, else the name alone. The drawing is decorative, inert and hidden from assistive technology; a sentence says what it shows.
 * Only the tabs «Inicio» and «Consulta» are controls.
 */
const props = withDefaults(defineProps<{ appearance: ResolvedWidgetAppearance; theme: 'light' | 'dark'; logoUrl: string | null; productName: string; brand?: boolean }>(), { brand: true });
/** The widget's `speech` icon, the same path on its 20 grid: the Tasuke mark of the header. */
const SPEECH = 'M4 4.5h12a1.5 1.5 0 0 1 1.5 1.5v7a1.5 1.5 0 0 1-1.5 1.5H9l-4 3v-3H4A1.5 1.5 0 0 1 2.5 13V6A1.5 1.5 0 0 1 4 4.5z';
const { t } = useI18n();
const view = ref<'home' | 'thread'>('home');
const tabs = computed(() => [
  { id: 'home', label: t('config.widget.preview.home') },
  { id: 'thread', label: t('config.widget.preview.thread') },
]);
const colors = computed(() => props.appearance.colors[props.theme]);
const style = computed(() => ({
  '--w-accent': colors.value.accent,
  '--w-accent-ink': colors.value.accentInk,
  '--w-ink': colors.value.ink,
  '--w-surface': colors.value.surface,
  '--w-edge': colors.value.edge,
  '--w-header-bg': colors.value.headerBackground,
  '--w-header-ink': colors.value.headerInk,
  '--w-radius': `${props.appearance.radius}px`,
  '--w-font': props.appearance.font === 'brand' ? "'Plus Jakarta Sans', system-ui, sans-serif" : 'inherit',
}));
const sample = (key: string): string => t(`config.widget.preview.sample.${key}`);
const summary = computed(() =>
  t('config.widget.preview.summary', {
    view: t(`config.widget.preview.${view.value}`).toLowerCase(),
    theme: t(`config.widget.colors.${props.theme}`).toLowerCase(),
    variant: t(`config.widget.mode.variantOption.${props.appearance.variant}.label`).toLowerCase(),
    header: colors.value.headerBackground,
    headerInk: colors.value.headerInk,
    accent: colors.value.accent,
    radius: props.appearance.radius,
  }),
);
const selectView = (id: string): void => {
  view.value = id === 'thread' ? 'thread' : 'home';
};
</script>

<template>
  <div class="wprev">
    <UiTabs
      data-part="preview-views"
      :model-value="view"
      :label="t('config.widget.preview.views')"
      :tabs="tabs"
      @update:model-value="selectView"
    />
    <p
      class="sr-only"
      data-part="preview-summary"
    >
      {{ summary }}
    </p>
    <div
      class="w"
      data-part="preview-drawing"
      :data-variant="appearance.variant"
      :data-view="view"
      :style="style"
      aria-hidden="true"
      inert
    >
      <div
        class="w-head"
        :class="{ 'w-head--home': view === 'home' }"
        data-part="preview-header"
      >
        <div class="w-head__bar">
          <span class="w-brand">
            <img
              v-if="logoUrl"
              class="w-brand__logo"
              :src="logoUrl"
              alt=""
            >
            <template v-else>
              <span
                v-if="brand"
                class="w-brand__mark"
                data-part="preview-mark"
              >
                <svg
                  viewBox="0 0 20 20"
                  width="20"
                  height="20"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.75"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  focusable="false"
                ><path :d="SPEECH" /></svg>
              </span>
              <span class="w-brand__name">{{ productName || sample('support') }}</span>
            </template>
          </span>
          <span class="w-close">×</span>
        </div>
        <template v-if="view === 'home'">
          <span class="w-head__title">{{ sample('greeting') }}</span>
          <span class="w-head__text">{{ sample('expectation') }}</span>
        </template>
        <template v-else>
          <span class="w-head__text">{{ sample('case') }}</span>
          <span class="w-head__subject">{{ sample('subject') }}</span>
        </template>
      </div>

      <div
        v-if="view === 'home'"
        class="w-body w-body--home"
      >
        <span class="w-card w-card--raised">
          <span class="w-card__eyebrow">{{ sample('waiting') }}</span>
          <strong>{{ sample('subject') }}</strong>
          <span class="w-muted">{{ sample('asked') }}</span>
          <span class="w-control w-control--tint">{{ sample('open') }}</span>
        </span>
        <span class="w-control w-control--accent">+ {{ sample('new') }}</span>
        <strong class="w-section">{{ sample('recent') }}</strong>
        <span class="w-card w-card--row">
          <strong>{{ sample('recentSubject') }}</strong>
          <span class="w-muted">{{ sample('recentMeta') }}</span>
        </span>
      </div>

      <div
        v-else-if="appearance.variant === 'case'"
        class="w-body"
      >
        <span class="w-status">{{ sample('status') }}</span>
        <span
          class="w-card"
          data-part="preview-message-card"
        >
          <span class="w-muted">{{ sample('customer') }}</span>
          <span>{{ sample('customerText') }}</span>
        </span>
        <span
          class="w-card"
          data-part="preview-message-card"
        >
          <span class="w-card__eyebrow">{{ sample('agent') }}</span>
          <span>{{ sample('agentText') }}</span>
        </span>
        <span class="w-control w-control--accent">{{ sample('reply') }}</span>
      </div>

      <div
        v-else
        class="w-body w-body--chat"
      >
        <span class="w-status">{{ sample('status') }}</span>
        <span
          class="w-bubble w-bubble--own"
          data-part="preview-bubble"
        >{{ sample('customerText') }}</span>
        <span
          class="w-bubble"
          data-part="preview-bubble"
        >{{ sample('agentText') }}</span>
        <span
          class="w-composer"
          data-part="preview-composer"
        >
          <span class="w-muted">{{ sample('composer') }}</span>
          <span class="w-send">→</span>
        </span>
      </div>
    </div>
  </div>
</template>

<style scoped>
.wprev {
  display: grid;
  gap: var(--space-3);
}

/* The widget in miniature: its own palette, never the panel's, so the admin sees the customer's colours. Cards round to min(r × 1.6, r + 6 px), controls to min(r × 1.2, r + 2 px). */
.w {
  --w-card-radius: min(calc(var(--w-radius) * 1.6), calc(var(--w-radius) + 6px));
  --w-control-radius: min(calc(var(--w-radius) * 1.2), calc(var(--w-radius) + 2px));
  --w-canvas: color-mix(in srgb, var(--w-ink) 4%, var(--w-surface));
  --w-tint: color-mix(in srgb, var(--w-accent) 10%, var(--w-surface));
  --w-muted: color-mix(in srgb, var(--w-ink) 68%, var(--w-surface));

  display: flex;
  flex-direction: column;
  width: 100%;
  max-width: 20rem;
  min-height: 30rem;
  margin-inline: auto;
  overflow: hidden;
  font-family: var(--w-font);
  font-size: 0.8125rem;
  line-height: 1.45;
  color: var(--w-ink);
  background: var(--w-canvas);
  border: 1px solid var(--color-line);
  border-radius: var(--w-card-radius);
  box-shadow: var(--shadow-raised);
  user-select: none;
}

.w-head {
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
  padding: 0.625rem 0.75rem 0.75rem;
  color: var(--w-header-ink);
  background: var(--w-header-bg);
}

.w-head--home {
  gap: 0.375rem;
  padding-bottom: 2.75rem;
}

.w-head__bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  min-height: 2rem;
}

.w-brand {
  display: inline-flex;
  align-items: center;
  gap: 0.5rem;
  min-width: 0;
  font-weight: 700;
}

.w-brand__logo {
  display: block;
  max-width: 8rem;
  max-height: 1.5rem;
  object-fit: contain;
}

/* The widget's mark: the speech bubble in the header's ink on its hover fill (the widget's `--_header-hover`), at the control radius. */
.w-brand__mark {
  display: grid;
  flex: none;
  place-items: center;
  width: 1.75rem;
  height: 1.75rem;
  color: var(--w-header-ink);
  background: color-mix(in srgb, var(--w-header-ink) 16%, var(--w-header-bg));
  border-radius: var(--w-control-radius);
}

.w-brand__mark svg {
  width: 1rem;
  height: 1rem;
}

.w-close {
  font-size: 1.125rem;
  line-height: 1;
}

.w-head__title {
  font-size: 1.125rem;
  font-weight: 800;
  line-height: 1.2;
}

.w-head__text {
  font-size: 0.75rem;
  opacity: 0.85;
}

.w-head__subject {
  font-weight: 700;
}

.w-body {
  display: flex;
  flex-direction: column;
  gap: 0.625rem;
  padding: 0.75rem;
}

.w-body--home {
  margin-top: -2.25rem;
}

.w-card {
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
  padding: 0.625rem 0.75rem;
  background: var(--w-surface);
  border: 1px solid var(--w-edge);
  border-radius: var(--w-card-radius);
}

.w-card--raised {
  border-color: transparent;
  box-shadow: var(--shadow-raised);
}

.w-card--row {
  border-color: transparent;
}

.w-card__eyebrow {
  font-weight: 700;
  color: var(--w-accent);
}

.w-muted {
  font-size: 0.75rem;
  color: var(--w-muted);
}

.w-section {
  margin-top: 0.25rem;
}

.w-control {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 2.25rem;
  font-weight: 700;
  border-radius: var(--w-control-radius);
}

.w-control--accent {
  color: var(--w-accent-ink);
  background: var(--w-accent);
}

.w-control--tint {
  color: var(--w-ink);
  background: var(--w-tint);
}

.w-status {
  align-self: flex-start;
  padding: 0.25rem 0.5rem;
  font-weight: 700;
  color: var(--w-ink);
  background: var(--w-tint);
  border-radius: var(--w-control-radius);
}

.w-body--chat {
  flex: 1 1 auto;
}

.w-bubble {
  align-self: flex-start;
  max-width: 85%;
  padding: 0.5rem 0.75rem;
  background: var(--w-surface);
  border: 1px solid var(--w-edge);
  border-radius: var(--w-card-radius);
}

.w-bubble--own {
  align-self: flex-end;
  color: var(--w-accent-ink);
  background: var(--w-accent);
  border-color: var(--w-accent);
}

.w-composer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-top: auto;
  padding: 0.5rem 0.5rem 0.5rem 0.75rem;
  background: var(--w-surface);
  border: 1px solid var(--w-edge);
  border-radius: var(--w-control-radius);
}

.w-send {
  display: grid;
  place-items: center;
  width: 1.75rem;
  height: 1.75rem;
  color: var(--w-accent-ink);
  background: var(--w-accent);
  border-radius: var(--w-control-radius);
}
</style>
