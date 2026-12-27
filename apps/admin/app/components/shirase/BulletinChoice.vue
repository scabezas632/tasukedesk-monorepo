<script setup lang="ts">
import { computed } from 'vue';
import type { BulletinSummary } from '@tasuke/sdk';
import { bulletinTitle, sinceThen } from '../../utils/bulletin-alerts';
import { affectedLine, worstImpact } from '../../utils/bulletins';
import { asSentence, windowWords } from '../../utils/maintenance';
import DraftTag from './DraftTag.vue';
import ImpactTag from './ImpactTag.vue';
import StageTag from './StageTag.vue';

/** One bulletin of a list to choose one of: its title, what it affects and since when (a maintenance says its hours), and how it is. The list gives the `name` that its options share. */
const props = defineProps<{ bulletin: BulletinSummary; name: string; now: number }>();
const chosen = defineModel<string>({ required: true });
const { t, locale } = useI18n();

const about = computed(() => {
  const { kind, components, startedAt, publishedAt, schedule } = props.bulletin;
  const saying = { t, locale: locale.value, now: props.now };
  const since = startedAt ?? publishedAt;
  const when = kind === 'MAINTENANCE' ? schedule !== null && asSentence(windowWords(schedule, saying)) : since !== null && sinceThen(since, saying);
  return [affectedLine(components), when].filter(Boolean).join('. ');
});
</script>

<template>
  <label
    class="choice"
    data-part="bulletin-choice"
  >
    <input
      v-model="chosen"
      type="radio"
      :name="name"
      :value="bulletin.id"
    >
    <span class="choice__words">
      <span class="choice__title">{{ bulletinTitle(bulletin, t) }}</span>
      <span class="choice__about">{{ about }}</span>
    </span>
    <DraftTag v-if="bulletin.publishedAt === null" />
    <StageTag
      v-else-if="bulletin.kind === 'MAINTENANCE'"
      :stage="bulletin.stage"
    />
    <ImpactTag
      v-else
      :state="worstImpact(bulletin.components) ?? 'DEGRADED'"
    />
  </label>
</template>

<style scoped>
.choice {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  gap: var(--space-2) var(--space-3);
  padding: var(--space-3);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-md);
  cursor: pointer;
}

.choice:has(input:checked) {
  background: var(--color-surface-sunken);
  border-color: var(--color-action-text);
}

.choice__words {
  display: grid;
  flex: 1 1 12rem;
  min-width: 0;
  overflow-wrap: anywhere;
}

.choice__title {
  font-weight: 700;
}

.choice__about {
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}
</style>
