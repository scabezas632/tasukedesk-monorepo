<script setup lang="ts">
import { computed } from 'vue';
import type { BulletinSummary } from '@tasuke/sdk';
import { bulletinTitle, isToReview, recoveredLine, sourceWords } from '../../utils/bulletin-alerts';
import { affectedLine, bulletinPath, sinceWords } from '../../utils/bulletins';
import UiButton from '../ui/UiButton.vue';
import AlertTag from './AlertTag.vue';
import BulletinRow from './BulletinRow.vue';
import ServiceName from './monitoring/ServiceName.vue';
import ShiraseLink from './ShiraseLink.vue';

/** ADR-0173 §6: the drafts that wait for a person because of an alert. The ones still failing are cards; one that recovered is a line, which goes away by itself. */
const props = defineProps<{ drafts: readonly BulletinSummary[]; publishes: boolean; writes: boolean; now: number }>();
defineEmits<{ discard: [draft: BulletinSummary] }>();
const { t, locale } = useI18n();
const saying = computed(() => ({ t, locale: locale.value, now: props.now }));
const waiting = computed(() => props.drafts.filter(isToReview));
const active = computed(() => waiting.value.filter(({ alerts }) => alerts.active > 0));
const recovered = computed(() => waiting.value.filter(({ alerts }) => alerts.active === 0));
/** What it is opened for: who may not write it only reads it. */
const opening = computed(() => t(props.writes ? 'shirase.bulletins.review.open' : 'shirase.bulletins.openIt'));
</script>

<template>
  <section
    v-if="waiting.length > 0"
    class="review"
    data-part="to-review"
  >
    <h2 tabindex="-1">
      {{ t('shirase.bulletins.review.title') }}
    </h2>
    <ul>
      <li
        v-for="draft in active"
        :key="draft.id"
        class="cfg-card alert"
        data-part="alert-card"
      >
        <p class="alert__line">
          <AlertTag active>
            {{ t('shirase.bulletins.alerts.active') }}
          </AlertTag>
          <span class="cfg-muted alert__since">{{ sinceWords(draft.alerts.firstFiredAt, saying) }}</span>
        </p>
        <h3>{{ bulletinTitle(draft, t) }}</h3>
        <p
          v-if="draft.components.length > 0"
          class="cfg-muted"
        >
          {{ affectedLine(draft.components) }}
        </p>
        <p class="cfg-muted alert__told">
          {{ t('shirase.bulletins.alerts.toldBy', { source: sourceWords(draft.alerts, saying) }, Math.max(1, draft.alerts.sources.length)) }}
          <ServiceName
            v-for="name in draft.alerts.services.names"
            :key="name"
            :name="name"
          />
          <span v-if="draft.alerts.services.more > 0">{{ t('shirase.monitoring.signals.more', { count: draft.alerts.services.more }) }}</span>
        </p>
        <p class="alert__actions">
          <ShiraseLink
            look="button"
            :to="bulletinPath(draft.id)"
          >
            {{ publishes ? t('shirase.bulletins.editor.review') : opening }}
          </ShiraseLink>
          <UiButton
            v-if="writes"
            variant="quiet"
            data-part="discard"
            :aria-label="t('shirase.bulletins.review.discardOf', { title: bulletinTitle(draft, t) })"
            @click="$emit('discard', draft)"
          >
            {{ t('shirase.bulletins.review.discard') }}
          </UiButton>
        </p>
      </li>
      <BulletinRow
        v-for="draft in recovered"
        :key="draft.id"
        class="cfg-card"
        icon="check"
        :title="bulletinTitle(draft, t)"
        :note="recoveredLine(draft.alerts, saying)"
        data-part="recovered-row"
      >
        <AlertTag :active="false">
          {{ t('shirase.bulletins.alerts.recovered') }}
        </AlertTag>
        <ShiraseLink :to="bulletinPath(draft.id)">
          {{ opening }}
        </ShiraseLink>
      </BulletinRow>
    </ul>
  </section>
</template>

<style scoped>
.review,
.review ul {
  display: grid;
  gap: var(--space-4);
}

.review ul {
  margin: 0;
  padding: 0;
  list-style: none;
}

.review h2,
.alert h3 {
  font-size: var(--text-md);
  overflow-wrap: anywhere;
}

.alert {
  display: grid;
  gap: var(--space-2);
}

.alert__line,
.alert__told,
.alert__actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
}

.alert__since,
.alert__told {
  font-size: var(--text-sm);
}

/* The name of a service may be longer than a phone. */
.alert__told > * {
  min-width: 0;
}
</style>
