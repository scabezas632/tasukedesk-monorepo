<script setup lang="ts">
import { computed } from 'vue';
import type { ArticleTally } from '@tasuke/sdk';
import { unanswered } from '../../utils/article-indicators';
import { ACADEMY_TAG } from '../../utils/articles';
import UiNotice from '../ui/UiNotice.vue';

/**
 * ADR-0170 §3, §4: the four figures of a period, presentational. Each share says of what; whoever left without answering is said apart, never as a yes; and where there is nothing to count the
 * figure is words, never a share of nothing. `settingsTo`: where the suggestions are turned on, for who may do it.
 */
const props = defineProps<{ totals: ArticleTally; suggestsArticles: boolean; productName: string; settingsTo?: string | undefined }>();
const { t } = useI18n();

interface Figure {
  readonly part: string;
  readonly label: string;
  /** A number, or in its place the words of why there is none. */
  readonly value?: string | undefined;
  readonly words?: string | undefined;
  readonly hint?: string | undefined;
  readonly settingsTo?: string | undefined;
}

const share = (part: number, whole: number): string => t('dojo.indicators.figures.of', { part, whole });

function suggestions(): Figure {
  const { shown, opened } = props.totals;
  const figure = { part: 'indicators-shown', label: t('dojo.indicators.figures.shown.label') };
  if (shown > 0) return { ...figure, value: share(opened, shown), hint: t('dojo.indicators.figures.shown.hint', shown) };
  if (opened > 0) return { ...figure, value: String(opened), hint: t('dojo.indicators.figures.shown.uncounted') };
  if (!props.suggestsArticles) return { ...figure, words: t('dojo.indicators.off.title'), hint: t('dojo.indicators.off.text', { product: props.productName }), settingsTo: props.settingsTo };
  return { ...figure, words: t('dojo.indicators.figures.shown.none'), hint: t('dojo.indicators.figures.shown.noneHint') };
}

/** The share of «Sí» among those who answered in one place. */
function solved(part: string, label: string, tally: Pick<ArticleTally, 'opened' | 'resolved' | 'unresolved'>): Figure {
  const answered = tally.resolved + tally.unresolved;
  const left = unanswered(tally);
  const hint = left > 0 ? t('dojo.indicators.figures.unanswered', { count: left }, left) : undefined;
  if (answered > 0) return { part, label, value: share(tally.resolved, answered), hint: hint ?? t('dojo.indicators.figures.allAnswered') };
  return { part, label, words: t(`dojo.indicators.figures.${tally.opened > 0 ? 'nobodyAnswered' : 'nobodyOpened'}`), hint };
}

function academy(): Figure {
  const part = 'academy-resolved';
  const label = t('dojo.indicators.figures.academy.label');
  const tally = props.totals.academy;
  if (tally.opened > 0) return solved(part, label, tally);
  return { part, label, words: t('dojo.indicators.figures.academy.none'), hint: t('dojo.indicators.figures.academy.noneHint', { product: props.productName, tag: ACADEMY_TAG }) };
}

function tickets(): Figure {
  const { opened, tickets: count } = props.totals;
  const figure = { part: 'indicators-tickets', label: t('dojo.indicators.figures.tickets.label') };
  if (opened + count === 0) return { ...figure, words: t('dojo.indicators.figures.tickets.none') };
  return { ...figure, value: String(count), hint: t('dojo.indicators.figures.tickets.hint') };
}

const figures = computed(() => [suggestions(), solved('indicators-resolved', t('dojo.indicators.figures.resolved'), props.totals), academy(), tickets()]);
/** Off now, with figures of when it was on. */
const stale = computed(() => !props.suggestsArticles && props.totals.shown + props.totals.opened > 0);
</script>

<template>
  <div
    class="figures"
    data-part="indicator-figures"
  >
    <UiNotice
      v-if="stale"
      tone="info"
      silent
      data-part="indicators-off"
    >
      {{ t('dojo.indicators.off.notice', { product: productName }) }}
    </UiNotice>
    <dl class="figures__card">
      <div
        v-for="figure in figures"
        :key="figure.part"
        class="figures__one"
        :data-part="figure.part"
      >
        <dt>{{ figure.label }}</dt>
        <dd :class="figure.value === undefined ? 'figures__words' : 'figures__value'">
          {{ figure.value ?? figure.words }}
        </dd>
        <dd
          v-if="figure.hint"
          class="figures__hint"
        >
          {{ figure.hint }}
        </dd>
        <dd v-if="figure.settingsTo">
          <NuxtLink
            class="figures__link"
            :to="figure.settingsTo"
          >
            {{ t('dojo.indicators.off.settings') }}
          </NuxtLink>
        </dd>
      </div>
    </dl>
  </div>
</template>

<style scoped>
.figures {
  display: grid;
  gap: var(--space-3);
  container-type: inline-size;
}

/* The lines between the figures are the card's own ground showing through a gap of 1 px: they stay right in a row, two by two and one by one. */
.figures__card {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 1px;
  margin: 0;
  overflow: hidden;
  background: var(--color-line);
  border: 1px solid var(--color-line-tint);
  border-radius: var(--radius-card);
  box-shadow: var(--shadow-raised);
}

@container (min-width: 30rem) {
  .figures__card {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@container (min-width: 56rem) {
  .figures__card {
    grid-template-columns: repeat(4, minmax(0, 1fr));
  }
}

.figures__one {
  min-width: 0;
  padding: var(--space-4) var(--space-5);
  background: var(--color-surface);
  overflow-wrap: anywhere;
}

.figures__one dt,
.figures__hint {
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

.figures__one dd {
  margin: 0;
}

.figures__value {
  font-family: var(--font-title);
  font-size: var(--text-xl);
  font-weight: 800;
  font-variant-numeric: tabular-nums;
}

.figures__words {
  padding-block: var(--space-1);
  font-weight: 700;
}

.figures__link {
  display: inline-flex;
  align-items: center;
  min-height: var(--tap);
  font-weight: 600;
  color: var(--color-action-text);
}
</style>
