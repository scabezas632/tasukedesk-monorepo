<script setup lang="ts">
import { computed, useId } from 'vue';
import { AUTOMATION_EVENT_GROUPS, STARTING_TIME_TRIGGER, TIME_RULE_STATUS_CATEGORIES, type TimeStatusScope, type TimeUnit, type TriggerDraft } from '../../utils/automation-rule-draft';
import { referenceLabel, statusesInCategory, withReferenced } from '../../utils/automation-rule-condition-fields';
import type { Lookup } from '../../utils/directory';
import { statusMark } from '../../utils/select-marks';
import UiInput from '../ui/UiInput.vue';
import UiSelect from '../ui/UiSelect.vue';

/** What triggers a rule (ADR-0085 §1): something that happens, or a time in a status. `amountError` and `scopeError` are said at the control they are about. */
const props = defineProps<{ lookup: Lookup; amountError?: string; scopeError?: string }>();
const trigger = defineModel<TriggerDraft>({ required: true });
const { t } = useI18n();
const name = useId();
type TimeTrigger = Extract<TriggerDraft, { kind: 'TIME' }>;

const kind = computed({
  get: () => trigger.value.kind,
  set: (next: TriggerDraft['kind']) => {
    trigger.value = next === 'TIME' ? STARTING_TIME_TRIGGER : { kind: 'EVENT', event: 'TICKET_CREATED' };
  },
});
const changeTime = (part: Partial<TimeTrigger>): void => {
  if (trigger.value.kind === 'TIME') trigger.value = { ...trigger.value, ...part };
};

/**
 * What the admin typed, as a number: only whole decimal digits count (the contract takes an integer, the API at least 1), so «1.5», «1e2», «0x10» or an
 * empty field stay NaN and the validation names them, never a silent 1 or another reading of the text.
 */
const WHOLE_NUMBER = /^\d+$/;
const setAmount = (raw: string): void => changeTime({ amount: WHOLE_NUMBER.test(raw.trim()) ? Number(raw.trim()) : Number.NaN });
const setScope = (scope: string): void => {
  if (trigger.value.kind === 'TIME') changeTime({ statusScope: scope as TimeStatusScope, statusId: scope === 'any' || scope !== trigger.value.statusScope ? null : trigger.value.statusId });
};

const unitOptions = computed(() => (['MINUTES', 'HOURS', 'DAYS'] as const).map((value) => ({ value, label: t(`config.automations.editor.timeUnitOption.${value}`) })));
const scopeOptions = computed(() => {
  const legacy = trigger.value.kind === 'TIME' && trigger.value.statusScope === 'CLOSED' ? ['CLOSED'] : [];
  return [
    { value: 'any', label: t('config.automations.editor.timeScopeAny') },
    ...[...TIME_RULE_STATUS_CATEGORIES, ...legacy].map((value) => ({ value, label: t(`config.automations.statusCategory.${value}`), mark: statusMark(value) })),
  ];
});
const statusOptions = computed(() => {
  if (trigger.value.kind !== 'TIME' || trigger.value.statusScope === 'any') return [];
  const { statusScope, statusId } = trigger.value;
  return withReferenced(
    [{ value: '', label: t('config.automations.editor.timeStatusAnyInCategory') }, ...statusesInCategory(props.lookup, statusScope)].map((option) => ({ ...option, mark: statusMark(statusScope) })),
    statusId,
    (id) => referenceLabel(props.lookup, 'status', id, t),
  );
});
</script>

<template>
  <fieldset class="trigger__kinds">
    <legend class="sr-only">{{ t('config.automations.steps.whenTitle') }}</legend>
    <label
      v-for="option in ['EVENT', 'TIME'] as const"
      :key="option"
      class="trigger__option trigger__option--kind"
    >
      <input
        v-model="kind"
        type="radio"
        :name="`${name}-kind`"
        :value="option"
        :data-part="`trigger-${option}`"
      >
      <span>
        <strong>{{ t(`config.automations.editor.${option === 'TIME' ? 'triggerTime' : 'triggerEvent'}`) }}</strong>
        <span class="trigger__hint">{{ t(`config.automations.editor.${option === 'TIME' ? 'triggerTimeHint' : 'triggerEventHint'}`) }}</span>
      </span>
    </label>
  </fieldset>

  <div
    v-if="trigger.kind === 'EVENT'"
    class="trigger__events"
    data-part="automation-event"
  >
    <fieldset
      v-for="group in AUTOMATION_EVENT_GROUPS"
      :key="group.id"
      class="trigger__group"
    >
      <legend class="trigger__legend">{{ t(`config.automations.eventGroup.${group.id}`) }}</legend>
      <label
        v-for="event in group.events"
        :key="event"
        class="trigger__option"
      >
        <input
          type="radio"
          :name="`${name}-event`"
          :value="event"
          :checked="trigger.event === event"
          :aria-labelledby="`${name}-${event}-name`"
          :aria-describedby="`${name}-${event}-hint`"
          @change="trigger = { kind: 'EVENT', event }"
        >
        <span>
          <strong :id="`${name}-${event}-name`">{{ t(`config.automations.eventName.${event}`) }}</strong>
          <span
            :id="`${name}-${event}-hint`"
            class="trigger__hint"
          >{{ t(`config.automations.eventDescription.${event}`) }}</span>
        </span>
      </label>
    </fieldset>
  </div>

  <div
    v-else
    class="trigger__time"
  >
    <UiInput
      :model-value="Number.isNaN(trigger.amount) ? '' : String(trigger.amount)"
      class="trigger__amount"
      data-part="automation-time-amount"
      :label="t('config.automations.editor.timeAmount')"
      :error="amountError"
      :control-attrs="{ inputmode: 'numeric' }"
      @update:model-value="setAmount"
    />
    <UiSelect
      :model-value="trigger.unit"
      data-part="automation-time-unit"
      :label="t('config.automations.editor.timeUnit')"
      :options="unitOptions"
      @update:model-value="(unit) => changeTime({ unit: unit as TimeUnit })"
    />
    <UiSelect
      :model-value="trigger.statusScope"
      data-part="automation-time-scope"
      :label="t('config.automations.editor.timeScope')"
      :options="scopeOptions"
      :error="scopeError"
      @update:model-value="setScope"
    />
    <UiSelect
      v-if="statusOptions.length > 0"
      :model-value="trigger.statusId ?? ''"
      data-part="automation-time-status"
      :label="t('config.automations.editor.timeStatus')"
      :options="statusOptions"
      @update:model-value="(statusId) => changeTime({ statusId: statusId === '' ? null : statusId })"
    />
  </div>
</template>

<style scoped>
fieldset {
  min-inline-size: 0;
  margin: 0;
  padding: 0;
  border: 0;
}
.trigger__kinds {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(14rem, 100%), 1fr));
  gap: var(--space-3);
}
/* Columns, not a grid: the short groups go one under the other beside the long one. */
.trigger__events {
  columns: 2 14rem;
  column-gap: var(--space-5);
}
.trigger__group {
  break-inside: avoid;
  padding-block-end: var(--space-3);
}
.trigger__legend {
  padding: 0;
  color: var(--color-ink-muted);
  font-size: var(--text-sm);
  font-weight: 600;
}
.trigger__option {
  display: flex;
  align-items: flex-start;
  padding-block: var(--space-2);
  gap: var(--space-3);
  min-block-size: var(--tap);
  cursor: pointer;
}
.trigger__option input {
  flex: none;
  inline-size: 1.25rem;
  block-size: 1.25rem;
  margin: 0;
  accent-color: var(--color-action);
}
.trigger__option--kind {
  align-items: flex-start;
  padding: var(--space-3) var(--space-4);
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-md);
}
.trigger__option--kind:has(input:checked) {
  border-color: var(--color-action-text);
  box-shadow: inset 0 0 0 1px var(--color-action-text);
}
.trigger__hint {
  display: block;
  color: var(--color-ink-muted);
  font-size: var(--text-sm);
}
.trigger__time {
  display: grid;
  grid-template-columns: 6rem minmax(7rem, 9rem) minmax(min(12rem, 100%), 1fr);
  gap: var(--space-3);
  align-items: start;
}
/* The controls of one line are as wide as their column and as tall as each other. */
.trigger__time :deep(.field__control) {
  inline-size: 100%;
  min-block-size: var(--tap);
}
.trigger__time > :nth-child(4) {
  grid-column: 3;
}
@container rule-editor (max-width: 44rem) {
  .trigger__time {
    grid-template-columns: minmax(0, 1fr) minmax(0, 1.4fr);
  }
  .trigger__time > :nth-child(n + 3) {
    grid-column: 1 / -1;
  }
}
</style>
