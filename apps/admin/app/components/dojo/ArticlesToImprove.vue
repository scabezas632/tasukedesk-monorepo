<script setup lang="ts">
import { computed } from 'vue';
import type { ArticleIndicator } from '@tasuke/sdk';
import { articlesToImprove } from '../../utils/article-indicators';
import type { IndicatorSay } from '../../utils/article-indicators';
import { formatShortDate } from '../../utils/format';
import IndicatorCard from './IndicatorCard.vue';

/** ADR-0170 §4, «Qué mejorar»: the articles the API gives a sign of, each with why. */
const props = defineProps<{ articles: readonly ArticleIndicator[] }>();
const { t, locale } = useI18n();
const say: IndicatorSay = (key, named = {}, count) => (count === undefined ? t(key, named) : t(key, named, count));

const rows = computed(() =>
  // A review is on a day of the calendar, counted in UTC (ADR-0170 §3).
  articlesToImprove(props.articles, { say, date: (day) => formatShortDate(day, locale.value, 'UTC') }).map(({ id, title, why, action }) => {
    const to = `/dojo/articles/${id}`;
    return { id, title, titleTo: to, detail: why, action: { label: t(`dojo.indicators.improve.${action}`), name: t(`dojo.indicators.improve.${action}Named`, { title }), to } };
  }),
);
</script>

<template>
  <IndicatorCard
    icon="triangle-alert"
    tone="improve"
    :title="t('dojo.indicators.improve.title')"
    :text="t('dojo.indicators.improve.text')"
    :none="t('dojo.indicators.improve.none')"
    :rows="rows"
    row-part="improve-row"
    data-part="articles-to-improve"
  />
</template>
