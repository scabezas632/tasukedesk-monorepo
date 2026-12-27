<script setup lang="ts">
import { computed, ref, shallowRef, useId, watch } from 'vue';
import type { BulletinBoard, BulletinSummary } from '@tasuke/sdk';
import { affectedLine, timeToday, worstImpact } from '../../utils/bulletins';
import { formatDateTime } from '../../utils/format';
import { asSentence, windowWords } from '../../utils/maintenance';
import { problemCode } from '../../utils/problem';
import ConfigDialog from '../config/ConfigDialog.vue';
import ImpactTag from '../shirase/ImpactTag.vue';
import StageTag from '../shirase/StageTag.vue';
import UiIcon from '../ui/UiIcon.vue';
import UiState from '../ui/UiState.vue';

/**
 * ADR-0173 §5: chooses the open bulletin of a ticket, read each time it opens. The one the ticket has is left out. It only asks: the parent sends the change, and a refusal is said
 * here (`error`, its code) with the choice kept.
 */
const props = withDefaults(defineProps<{ open: boolean; bulletinId: string | null; now: number; busy?: boolean; error?: string }>(), { busy: false, error: undefined });
const emit = defineEmits<{ submit: [bulletinId: string]; close: [] }>();
const { t, locale } = useI18n();
const api = useApi();
const name = useId();

const bulletins = shallowRef<readonly BulletinSummary[]>();
const failure = ref<string>();
const chosen = ref('');
watch(
  () => props.open,
  async (asked) => {
    bulletins.value = undefined;
    failure.value = undefined;
    chosen.value = '';
    if (!asked) return;
    try {
      bulletins.value = (await api<BulletinBoard>('/api/bulletins')).open;
    } catch (error) {
      failure.value = problemCode(error);
    }
  },
  { immediate: true },
);
const choices = computed(() => (bulletins.value ?? []).filter((bulletin) => bulletin.id !== props.bulletinId));

/** «iBuilder · Ingreso. Desde las 09:12»; a maintenance says its hours. */
function about({ kind, components, startedAt, publishedAt, schedule }: BulletinSummary): string {
  const since = startedAt ?? publishedAt ?? '';
  const time = timeToday(since, props.now, locale.value);
  const when =
    kind === 'MAINTENANCE'
      ? asSentence(schedule === null ? '' : windowWords(schedule, { t, locale: locale.value, now: props.now }))
      : time === undefined
        ? t('shirase.bulletins.choose.sinceDate', { date: formatDateTime(since, locale.value) })
        : t('shirase.bulletins.choose.sinceTime', { time });
  return [affectedLine(components), when].filter(Boolean).join('. ');
}

function submit(): void {
  if (chosen.value !== '') emit('submit', chosen.value);
}
</script>

<template>
  <ConfigDialog
    :open="open"
    :title="t(`shirase.bulletins.choose.${bulletinId === null ? 'action' : 'other'}`)"
    :submit-label="t('shirase.bulletins.choose.submit')"
    :busy="busy"
    :disabled="chosen === ''"
    :error="error"
    @submit="submit"
    @close="emit('close')"
  >
    <p class="choose__muted">
      {{ t('shirase.bulletins.choose.intro') }}
    </p>
    <UiState
      v-if="failure !== undefined"
      kind="error"
      :code="failure"
    />
    <UiState
      v-else-if="bulletins === undefined"
      kind="loading"
      :title="t('common.loading')"
    />
    <p
      v-else-if="choices.length === 0"
      class="choose__none"
    >
      {{ t(`shirase.bulletins.choose.${bulletins.length === 0 ? 'none' : 'noOther'}`) }}
    </p>
    <fieldset
      v-else
      class="choose__list"
    >
      <legend class="sr-only">
        {{ t('shirase.bulletins.choose.list') }}
      </legend>
      <label
        v-for="bulletin in choices"
        :key="bulletin.id"
        class="choose__row"
        data-part="bulletin-choice"
      >
        <input
          v-model="chosen"
          type="radio"
          :name="name"
          :value="bulletin.id"
        >
        <span class="choose__words">
          <span class="choose__title">{{ bulletin.title }}</span>
          <span class="choose__muted">{{ about(bulletin) }}</span>
        </span>
        <StageTag
          v-if="bulletin.kind === 'MAINTENANCE'"
          :stage="bulletin.stage"
        />
        <ImpactTag
          v-else
          :state="worstImpact(bulletin.components) ?? 'DEGRADED'"
        />
      </label>
    </fieldset>
    <p class="choose__muted choose__note">
      <UiIcon
        name="info"
        :size="16"
      />{{ t('shirase.bulletins.choose.note') }}
    </p>
  </ConfigDialog>
</template>

<style scoped>
.choose__muted {
  margin: 0;
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

.choose__none {
  margin: 0;
}

.choose__list {
  display: grid;
  gap: var(--space-2);
  margin: 0;
  padding: 0;
  border: 0;
}

.choose__row {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  gap: var(--space-2) var(--space-3);
  padding: var(--space-3);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-md);
  cursor: pointer;
}

.choose__row:has(input:checked) {
  background: var(--color-surface-sunken);
  border-color: var(--color-action-text);
}

.choose__words {
  display: grid;
  flex: 1 1 12rem;
  min-width: 0;
  overflow-wrap: anywhere;
}

.choose__title {
  font-weight: 700;
}

.choose__note {
  display: flex;
  align-items: center;
  gap: var(--space-2);
}
</style>
