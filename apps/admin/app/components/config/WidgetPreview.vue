<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { ResolvedWidgetAppearance } from '@tasuke/sdk';
import { WIDGET_VIEWS } from '../../utils/widget-appearance';
import type { WidgetView } from '../../utils/widget-appearance';
import UiTabs from '../ui/UiTabs.vue';
import UiTasu from '../ui/UiTasu.vue';

/**
 * The live preview of the product «Widget» page (ADR-0107 §17): the B′ widget in miniature, drawn here because the panel cannot import the widget. It paints the
 * appearance it is given (the draft resolved over the organization, so unsaved changes show) in one theme: the header colours, the radius, the font, the logo and
 * the variant (case cards or chat bubbles; in chat no mark sits beside Support's bubbles, a user decision of 2026-11-12). The header's mark follows the widget
 * (ADR-0107 point 21): the product's logo, else the Tasuke mark (the widget's speech-bubble icon, `packages/widget/src/elements/icons.ts`) beside the product's
 * name while the brand layer is on, else the name alone. Tasu shows in «Vacío» (the widget's empty home) and the seal 済 on the case of «Resuelta», each while
 * the brand layer and its switch are on; turning a switch opens the view where its piece lives, so the change shows at once, and who draws it may open one (`view`). The drawing is decorative, inert and
 * hidden from assistive technology; a sentence says what it shows. Only the tabs are controls.
 */
const props = withDefaults(defineProps<{ appearance: ResolvedWidgetAppearance; theme: 'light' | 'dark'; logoUrl: string | null; productName: string; brand?: boolean }>(), { brand: true });
/** The widget's `speech` icon, the same path on its 20 grid: the Tasuke mark of the header. */
const SPEECH = 'M4 4.5h12a1.5 1.5 0 0 1 1.5 1.5v7a1.5 1.5 0 0 1-1.5 1.5H9l-4 3v-3H4A1.5 1.5 0 0 1 2.5 13V6A1.5 1.5 0 0 1 4 4.5z';
const { t } = useI18n();
const view = defineModel<WidgetView>('view', { default: 'home' });
const tabs = computed(() => WIDGET_VIEWS.map((id) => ({ id, label: t(`config.widget.preview.${id}`) })));
const colors = computed(() => props.appearance.colors[props.theme]);
/** The brand layer's pieces, as the widget decides them: the layer on, and the product's switch on. */
const tasuShown = computed(() => props.brand && props.appearance.tasu);
const sealShown = computed(() => props.brand && props.appearance.seal);
watch(
  () => props.appearance.tasu,
  () => (view.value = 'empty'),
);
watch(
  () => props.appearance.seal,
  () => (view.value = 'solved'),
);
/**
 * In a row too narrow for the four tabs (a phone with large text) the row scrolls: the selected tab is brought into it, so a view opened by a switch shows its
 * tab. Only the row moves, never the page, which stays on the switch the admin just turned.
 */
const tabsRow = ref<{ $el: HTMLElement } | null>(null);
watch(
  view,
  () => {
    const row = tabsRow.value?.$el;
    const tab = row?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (row === undefined || tab === null || tab === undefined) return;
    const rowBox = row.getBoundingClientRect();
    const tabBox = tab.getBoundingClientRect();
    if (tabBox.left < rowBox.left) row.scrollLeft -= rowBox.left - tabBox.left;
    else if (tabBox.right > rowBox.right) row.scrollLeft += tabBox.right - rowBox.right;
  },
  { flush: 'post' },
);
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
  // The widget's vermilion per theme (`--_seal`), never themed by the host.
  '--w-seal': props.theme === 'dark' ? '#f0705f' : '#bf3a2d',
}));
const sample = (key: string): string => t(`config.widget.preview.sample.${key}`);
/** In the views that hold a piece of the brand layer, whether it shows. */
const brandNote = computed((): string | undefined => {
  if (view.value === 'empty') return tasuShown.value ? t('config.widget.preview.tasuShown', { category: t(`config.brand.tasu.category.${props.appearance.tasuCategory}.label`) }) : t('config.widget.preview.tasuHidden');
  if (view.value === 'solved') return t(sealShown.value ? 'config.widget.preview.sealShown' : 'config.widget.preview.sealHidden');
  return undefined;
});
const summary = computed(() => {
  const drawing = t('config.widget.preview.summary', {
    view: t(`config.widget.preview.${view.value}`).toLowerCase(),
    theme: t(`config.widget.colors.${props.theme}`).toLowerCase(),
    variant: t(`config.widget.mode.variantOption.${props.appearance.variant}.label`).toLowerCase(),
    header: colors.value.headerBackground,
    headerInk: colors.value.headerInk,
    accent: colors.value.accent,
    radius: props.appearance.radius,
  });
  return brandNote.value === undefined ? drawing : `${drawing} ${brandNote.value}`;
});
const selectView = (id: string): void => {
  view.value = WIDGET_VIEWS.find((known) => known === id) ?? 'home';
};
</script>

<template>
  <div class="wprev">
    <UiTabs
      ref="tabsRow"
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
        :class="{ 'w-head--home': view === 'home' || view === 'empty' }"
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
          <span
            class="w-tools"
            data-part="preview-tools"
          >
            <span class="w-text-size">Aa</span>
            <span class="w-close">×</span>
          </span>
        </div>
        <template v-if="view === 'home' || view === 'empty'">
          <span class="w-head__title">{{ sample('greeting') }}</span>
          <span class="w-head__text">{{ sample('expectation') }}</span>
        </template>
        <template v-else-if="view === 'thread'">
          <span class="w-head__text">{{ sample('case') }}</span>
          <span class="w-head__subject">{{ sample('subject') }}</span>
        </template>
        <template v-else>
          <span class="w-head__text">{{ sample('solvedCase') }}</span>
          <span class="w-head__subject">{{ sample('solvedSubject') }}</span>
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
        v-else-if="view === 'empty'"
        class="w-body w-body--home"
      >
        <span class="w-card w-card--raised w-empty">
          <UiTasu
            v-if="tasuShown"
            class="w-empty__tasu"
            pose="inbox-zero"
            :category="appearance.tasuCategory"
            height="4.5rem"
            data-part="preview-tasu"
          />
          <strong>{{ sample('emptyTitle') }}</strong>
          <span class="w-muted">{{ sample('emptyText') }}</span>
          <span class="w-control w-control--accent w-empty__new">+ {{ sample('new') }}</span>
        </span>
      </div>

      <div
        v-else-if="view === 'solved'"
        class="w-body"
        :class="{ 'w-body--chat': appearance.variant === 'chat' }"
      >
        <span
          class="w-card w-card--raised"
          data-part="preview-case"
        >
          <span class="w-case__top">
            <span class="w-case__status">
              <span class="w-status w-status--plain">{{ sample('solvedStatus') }}</span>
              <span class="w-muted">{{ sample('solvedOn') }}</span>
            </span>
            <span
              v-if="sealShown"
              class="w-seal"
              data-part="preview-seal"
            >済</span>
          </span>
          <span>{{ sample('solvedText') }}</span>
        </span>
        <template v-if="appearance.variant === 'case'">
          <span
            class="w-card"
            data-part="preview-message-card"
          >
            <span class="w-card__eyebrow">{{ sample('solvedAgent') }}</span>
            <span>{{ sample('solvedAgentText') }}</span>
          </span>
          <span class="w-control w-control--tint">{{ sample('writeAgain') }}</span>
        </template>
        <template v-else>
          <span
            class="w-bubble"
            data-part="preview-bubble"
          >{{ sample('solvedAgentText') }}</span>
          <span
            class="w-composer"
            data-part="preview-composer"
          >
            <span class="w-muted">{{ sample('composer') }}</span>
            <span class="w-send">→</span>
          </span>
        </template>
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

/* Four views in the preview's narrow column: tighter tabs, so every one stays in sight without scrolling. */
.wprev :deep(.tabs__tab) {
  padding-inline: var(--space-2);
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

.w-tools {
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: 0.75rem;
}

/* What opens the size of the text in the widget (ADR-0175). */
.w-text-size {
  font-weight: 700;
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

.w-status--plain {
  font-size: 0.75rem;
  background: color-mix(in srgb, var(--w-ink) 6%, var(--w-surface));
  border: 1px solid var(--w-edge);
}

/* The widget's empty home (`renderEmpty`): the raised card with Tasu over the centred message, then «Nueva consulta». */
.w-empty {
  align-items: center;
  gap: 0.375rem;
  padding: 1rem 0.75rem 0.75rem;
  text-align: center;
}

.w-empty__new {
  align-self: stretch;
  margin-top: 0.375rem;
}

/* The case card of a solved request: its status on the left, the seal on the right, as the widget's `case-top`. */
.w-case__top {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 0.5rem;
}

.w-case__status {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 0.25rem;
}

/* The widget's hanko (`.seal`): a tilted vermilion double ring with the kanji in Klee One, scaled to the miniature. */
.w-seal {
  display: grid;
  flex: none;
  place-items: center;
  width: 2.75rem;
  height: 2.75rem;
  font-family: var(--font-planner);
  font-size: 1.25rem;
  font-weight: 600;
  line-height: 1;
  color: var(--w-seal);
  border-radius: 50%;
  box-shadow:
    inset 0 0 0 2px var(--w-seal),
    inset 0 0 0 3.25px var(--w-surface),
    inset 0 0 0 4.25px var(--w-seal);
  transform: rotate(-7deg);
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
