<script setup lang="ts">
import { computed } from 'vue';
import type { ArticleIndicators } from '@tasuke/sdk';
import { ACADEMY_TAG } from '../../utils/articles';
import UiNotice from '../ui/UiNotice.vue';
import UiState from '../ui/UiState.vue';
import ArticleFigures from './ArticleFigures.vue';

/**
 * ADR-0170 §3, §4: how the articles did in a period, presentational: those the widget offered before a ticket, the most shown first, and apart those the customers opened in the academy,
 * the most opened first, because nobody opens one there to avoid a ticket. A place with nothing to count says why instead of showing zeros: the product does not suggest its articles, has
 * none published, or nobody was shown or opened any. An article the customers no longer read is listed only where there is something to say of it.
 * `settingsTo`: where the suggestions are turned on, for who may do it.
 */
const props = defineProps<{ indicators: ArticleIndicators; productName: string; settingsTo?: string | undefined }>();
const { t } = useI18n();

const written = computed(() => props.indicators.items.some((item) => item.published));
/** Why a place has no figures, or nothing when it has. */
const unsuggested = computed(() => {
  const { suggestsArticles, totals } = props.indicators;
  if (totals.shown + totals.opened > 0) return undefined;
  if (!suggestsArticles) return 'off';
  return written.value ? 'empty' : 'unwritten';
});
const unopened = computed(() => {
  if (props.indicators.totals.academy.opened > 0) return undefined;
  return written.value ? 'academy.empty' : 'unwritten';
});

const suggested = computed(() => props.indicators.items.filter((item) => item.published || item.shown + item.opened > 0).map((item) => ({ ...item, tally: item })));
const inAcademy = computed(() =>
  props.indicators.items
    .filter((item) => item.published || item.academy.opened > 0)
    .map((item) => ({ ...item, tally: item.academy }))
    .sort((a, b) => b.tally.opened - a.tally.opened),
);
</script>

<template>
  <UiState
    v-if="unsuggested === 'unwritten' && unopened === 'unwritten'"
    kind="empty"
    :title="t('dojo.indicators.unwritten.title')"
    :description="t('dojo.indicators.unwritten.text', { product: productName })"
  />
  <div
    v-else
    class="did"
  >
    <section
      class="did__place"
      aria-labelledby="indicators-suggested"
      data-part="indicators-suggested"
    >
      <h2 id="indicators-suggested">
        {{ t('dojo.indicators.suggested') }}
      </h2>
      <UiState
        v-if="unsuggested"
        kind="empty"
        :title="t(`dojo.indicators.${unsuggested}.title`)"
        :description="t(`dojo.indicators.${unsuggested}.text`, { product: productName })"
      >
        <template
          v-if="unsuggested === 'off' && settingsTo"
          #actions
        >
          <NuxtLink :to="settingsTo">
            {{ t('dojo.indicators.off.settings') }}
          </NuxtLink>
        </template>
      </UiState>
      <template v-else>
        <UiNotice
          v-if="!indicators.suggestsArticles"
          tone="info"
          silent
          data-part="indicators-off"
        >
          {{ t('dojo.indicators.off.notice', { product: productName }) }}
        </UiNotice>
        <ArticleFigures
          copy="dojo.indicators"
          part="indicators"
          :figures="['shown', 'opened', 'resolved', 'unanswered', 'tickets']"
          :totals="indicators.totals"
          :items="suggested"
        >
          <p class="did__note">
            {{ t('dojo.indicators.table.note') }}
          </p>
        </ArticleFigures>
      </template>
    </section>
    <section
      class="did__place"
      aria-labelledby="indicators-academy"
      data-part="indicators-academy"
    >
      <h2 id="indicators-academy">
        {{ t('dojo.indicators.academy.title') }}
      </h2>
      <div
        v-if="unopened"
        class="cfg-card did__unopened"
      >
        <UiState
          kind="empty"
          compact
          :title="t(`dojo.indicators.${unopened}.title`)"
          :description="t(`dojo.indicators.${unopened}.text`, { product: productName, tag: ACADEMY_TAG })"
        />
      </div>
      <ArticleFigures
        v-else
        copy="dojo.indicators.academy"
        part="academy"
        :figures="['opened', 'resolved', 'unanswered']"
        :totals="indicators.totals.academy"
        :items="inAcademy"
      />
    </section>
  </div>
</template>

<style scoped>
.did,
.did__place {
  display: grid;
  gap: var(--space-4);
  min-width: 0;
}
.did {
  gap: var(--space-5);
}
.did__place h2,
.did__note {
  margin: 0;
}
.did__place h2 {
  font-size: var(--text-lg);
}
/* Plain and at the start: the screen shows one Tasu at most, and a product may have no academy for a long time. */
.did__unopened > * {
  padding: 0;
}
.did__note {
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}
</style>
