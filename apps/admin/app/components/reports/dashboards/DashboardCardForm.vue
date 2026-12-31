<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, useId, useTemplateRef, watch } from 'vue';
import type { ReportCardDefinition, ReportCardResult } from '@tasuke/sdk';
import {
  cardProblem, definitionOf, filterDimensions, filterName, filterValues, groupingChoices, groupingKey, isAboutAgents, MAX_CARD_FILTERS, MAX_REPORT_NAME, NONE_VALUE, partKey, REPORT_SHAPES, shapeFits, withFilter, withGrouping, withMeasure,
} from '../../../utils/report-draft';
import type { DraftCard, DraftSources } from '../../../utils/report-draft';
import { REPORT_MEASURES } from '../../../utils/report-results';
import type { ReportMeasure } from '../../../utils/report-results';
import UiInput from '../../ui/UiInput.vue';
import UiNotice from '../../ui/UiNotice.vue';
import UiSelect from '../../ui/UiSelect.vue';
import DashboardCard from './DashboardCard.vue';
import ReportFilterField from './ReportFilterField.vue';

/**
 * One card while it is written (ADR-0192 §1 to §3), with the result it would show beside it. Each control offers only what goes with the rest, and a change leaves a card that can be computed; the
 * preview is asked for a moment after the last change of what is computed, never for the title, the shape or the width. `marked` shows what is missing, from the first attempt to save.
 */
const props = defineProps<{ card: DraftCard; sources: DraftSources; hides: boolean; marked: boolean; days: number | undefined; preview: (card: ReportCardDefinition) => Promise<ReportCardResult> }>();
const emit = defineEmits<{ change: [card: DraftCard] }>();
const { t } = useI18n();
const say = (key: string, params: Record<string, unknown> = {}): string => t(`analytics.dashboards.${key}`, params);

const measures = Object.entries(REPORT_MEASURES).map(([value, { subject }]) => ({ value, label: say(`measure.${value}`), group: say(`editor.subject.${subject}`) }));
const hours = (['BUSINESS', 'ELAPSED'] as const).map((value) => ({ value, label: say(`hours.${value}`) }));
const widths = (['HALF', 'FULL'] as const).map((value) => ({ value, label: say(`editor.widths.${value}`) }));
const shapes = computed(() => REPORT_SHAPES.map((value) => ({ value, label: say(`editor.shapes.${value}`), disabled: !shapeFits(value, props.card.groupings) })));
const groupings = computed(() => ([0, 1] as const).map((index) => groupingChoices(props.card, index, props.sources, t)));
const keyAt = (index: 0 | 1): string => (props.card.groupings[index] === undefined ? '' : groupingKey(props.card.groupings[index]));
const addable = computed(() => (props.card.filters.length >= MAX_CARD_FILTERS ? [] : filterDimensions(props.card, props.sources, t)));
const problem = computed(() => (props.marked ? cardProblem(props.card) : undefined));

const set = (change: Partial<DraftCard>): void => emit('change', { ...props.card, ...change });

/** What is computed: a filter with no value yet is not one, and without a title the card is named for what it measures. */
const definition = computed<ReportCardDefinition>(() => {
  const card = definitionOf(props.card);
  return { ...card, title: card.title === '' ? say(`measure.${card.measure}`) : card.title, filters: card.filters.filter(({ values }) => values.length > 0) };
});
const wanted = computed(() => JSON.stringify([props.days, definition.value.measure, definition.value.hours, definition.value.groupings, definition.value.filters]));
const shapeHint = useId();
const PAUSE = 400;
const asked = ref(wanted.value);
let timer: ReturnType<typeof setTimeout> | undefined;
watch(wanted, (next) => {
  clearTimeout(timer);
  timer = setTimeout(() => (asked.value = next), PAUSE);
});
onBeforeUnmount(() => clearTimeout(timer));

const title = useTemplateRef<{ readonly control: HTMLInputElement | HTMLTextAreaElement | null }>('title');
onMounted(() => props.card.title === '' && title.value?.control?.focus());
</script>

<template>
  <div
    class="card-form"
    data-part="card-form"
  >
    <div class="card-form__fields">
      <UiInput
        ref="title"
        :model-value="card.title"
        :label="say('editor.cardTitle')"
        :maxlength="MAX_REPORT_NAME"
        required
        :error="problem === 'title' ? say('editor.titleRequired') : undefined"
        @update:model-value="set({ title: $event })"
      />
      <UiSelect
        :model-value="card.measure"
        :label="say('editor.measure')"
        :options="measures"
        @update:model-value="emit('change', withMeasure(card, $event as ReportMeasure))"
      />
      <UiSelect
        v-if="card.hours !== null"
        :model-value="card.hours"
        :label="say('editor.hours')"
        :options="hours"
        @update:model-value="set({ hours: $event as DraftCard['hours'] })"
      />
      <div class="card-form__pair">
        <UiSelect
          :model-value="keyAt(0)"
          :label="say('editor.first')"
          :placeholder="say('editor.noFirst')"
          :options="groupings[0] ?? []"
          @update:model-value="emit('change', withGrouping(card, 0, $event))"
        />
        <UiSelect
          v-if="card.groupings.length > 0"
          :model-value="keyAt(1)"
          :label="say('editor.second')"
          :placeholder="say('editor.noSecond')"
          :options="groupings[1] ?? []"
          @update:model-value="emit('change', withGrouping(card, 1, $event))"
        />
      </div>
      <div class="card-form__pair">
        <UiSelect
          :model-value="card.shape"
          :label="say('editor.shape')"
          :options="shapes"
          :described-by="shapeHint"
          @update:model-value="set({ shape: $event as DraftCard['shape'] })"
        />
        <UiSelect
          :model-value="card.width"
          :label="say('editor.width')"
          :options="widths"
          @update:model-value="set({ width: $event as DraftCard['width'] })"
        />
        <p
          :id="shapeHint"
          class="card-form__hint"
        >
          {{ say('editor.shapeHint') }}
        </p>
      </div>
      <div
        class="card-form__filters"
        role="group"
        :aria-label="say('editor.filters')"
      >
        <ReportFilterField
          v-for="filter in card.filters"
          :key="partKey(filter)"
          :name="filterName(filter, sources, t)"
          :choices="filterValues(filter, sources, t)"
          :model-value="filter.values.map((value) => value ?? NONE_VALUE)"
          :error="problem === 'filters' && filter.values.length === 0 ? say('editor.filterRequired') : undefined"
          @update:model-value="emit('change', withFilter(card, partKey(filter), $event))"
          @drop="emit('change', withFilter(card, partKey(filter), undefined))"
        />
        <UiSelect
          v-if="addable.length > 0"
          controlled
          model-value=""
          :label="say('editor.addFilter')"
          :placeholder="say('editor.chooseFilter')"
          :options="addable"
          @update:model-value="$event !== '' && emit('change', withFilter(card, $event, []))"
        />
      </div>
      <UiNotice
        v-if="hides && isAboutAgents(card)"
        tone="info"
        compact
        data-part="card-agents"
      >
        {{ say('editor.agents') }}
      </UiNotice>
    </div>
    <div
      class="card-form__preview"
      data-part="card-preview"
    >
      <p class="card-form__about">
        <strong>{{ say('editor.preview') }}</strong>
        <span>{{ days === undefined ? say('editor.previewWaits') : t('analytics.dashboards.editor.previewDays', { count: days }, days) }}</span>
      </p>
      <DashboardCard
        v-if="days !== undefined"
        :card="definition"
        :load="() => preview(definition)"
        :load-key="asked"
        preview
      />
    </div>
  </div>
</template>

<style scoped>
.card-form {
  display: grid;
  gap: var(--space-5);
  min-inline-size: 0;
}

.card-form__fields,
.card-form__filters,
.card-form__preview {
  display: grid;
  align-content: start;
  gap: var(--space-3);
  min-inline-size: 0;
}

.card-form__pair {
  display: grid;
  align-items: start;
  gap: var(--space-3);
  grid-template-columns: repeat(auto-fit, minmax(min(9rem, 100%), 1fr));
}

.card-form__hint {
  grid-column: 1 / -1;
  margin: 0;
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

/* The preview stands on a card: it keeps its edge and rests flat on it. */
.card-form__preview :deep(.dash-card) {
  box-shadow: none;
}

.card-form__about {
  display: flex;
  flex-wrap: wrap;
  gap: 0 var(--space-2);
  margin: 0;
  font-size: var(--text-sm);
}

.card-form__about span {
  color: var(--color-ink-muted);
}

/* The width of the card, not of the window: what is written and what comes of it side by side when both fit. */
@container (min-width: 52rem) {
  .card-form {
    grid-template-columns: minmax(0, 24rem) minmax(0, 1fr);
  }

  .card-form__preview {
    position: sticky;
    inset-block-start: var(--space-4);
    align-self: start;
  }
}
</style>
