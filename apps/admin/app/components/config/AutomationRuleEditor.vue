<script setup lang="ts">
import { computed, ref } from 'vue';
import type { AutomationAction } from '@tasuke/sdk';
import type { AutomationRuleActions } from '../../composables/useAutomationRules';
import {
  AUTOMATION_EVENTS,
  TIME_RULE_STATUS_CATEGORIES,
  type RuleDraft,
  type TimeStatusScope,
  ruleDraftValidationIssue,
} from '../../utils/automation-rule-draft';
import { STATUS_CATEGORIES } from '../../utils/ticket-query';
import { problemMessageKey } from '../../utils/problem';
import UiButton from '../ui/UiButton.vue';
import UiCheckbox from '../ui/UiCheckbox.vue';
import UiInput from '../ui/UiInput.vue';
import UiSelect from '../ui/UiSelect.vue';

/** Form to create or change one automation rule (ADR-0085 §7, D10-2): name, trigger, one action row at a time, stop flag. */
const props = defineProps<{
  draft: RuleDraft;
  ruleId?: string;
  version?: number;
  actions: AutomationRuleActions;
}>();
const emit = defineEmits<{ done: []; cancel: [] }>();
const { t, te } = useI18n();

const cloneDraft = (draft: RuleDraft): RuleDraft => JSON.parse(JSON.stringify(draft)) as RuleDraft;
const form = ref<RuleDraft>(cloneDraft(props.draft));
const busy = ref(false);
const notice = ref<string>();

const triggerKind = computed({
  get: () => form.value.trigger.kind,
  set: (kind: string) => {
    if (kind === 'TIME') form.value.trigger = { kind: 'TIME', amount: 4, unit: 'DAYS', statusScope: 'any', statusId: null };
    else form.value.trigger = { kind: 'EVENT', event: 'TICKET_CREATED' };
  },
});

const eventValue = computed({
  get: () => (form.value.trigger.kind === 'EVENT' ? form.value.trigger.event : 'TICKET_CREATED'),
  set: (event: string) => {
    if (form.value.trigger.kind === 'EVENT') form.value.trigger = { kind: 'EVENT', event: event as typeof AUTOMATION_EVENTS[number] };
  },
});

const timeAmount = computed({
  get: () => (form.value.trigger.kind === 'TIME' ? String(form.value.trigger.amount) : '4'),
  set: (raw: string) => {
    if (form.value.trigger.kind !== 'TIME') return;
    form.value.trigger = { ...form.value.trigger, amount: Number.parseInt(raw, 10) || 1 };
  },
});

const timeUnit = computed({
  get: () => (form.value.trigger.kind === 'TIME' ? form.value.trigger.unit : 'DAYS'),
  set: (unit: string) => {
    if (form.value.trigger.kind !== 'TIME') return;
    form.value.trigger = { ...form.value.trigger, unit: unit as 'MINUTES' | 'HOURS' | 'DAYS' };
  },
});

const timeScope = computed({
  get: () => (form.value.trigger.kind === 'TIME' ? form.value.trigger.statusScope : 'any'),
  set: (scope: string) => {
    if (form.value.trigger.kind !== 'TIME') return;
    const next = scope as TimeStatusScope;
    const prev = form.value.trigger.statusScope;
    form.value.trigger = {
      ...form.value.trigger,
      statusScope: next,
      statusId: next === 'any' || next !== prev ? null : form.value.trigger.statusId,
    };
  },
});

const replacePrimaryAction = (action: AutomationAction): void => {
  form.value.actions = [action, ...form.value.actions.slice(1)];
};

const actionType = computed({
  get: () => form.value.actions[0]?.type ?? 'SET_PRIORITY',
  set: (type: string) => {
    replacePrimaryAction(defaultAction(type));
  },
});

function defaultAction(type: string): AutomationAction {
  switch (type) {
    case 'SET_STATUS_CATEGORY':
      return { type: 'SET_STATUS_CATEGORY', category: 'OPEN' };
    case 'ADD_INTERNAL_NOTE':
      return { type: 'ADD_INTERNAL_NOTE', note: { source: 'TEXT', text: '' } };
    case 'SEND_CUSTOMER_NOTICE':
      return { type: 'SEND_CUSTOMER_NOTICE', template: '' };
    default:
      return { type: 'SET_PRIORITY', priority: 'NORMAL' };
  }
}

const priority = computed({
  get: () => (form.value.actions[0]?.type === 'SET_PRIORITY' ? form.value.actions[0].priority : 'NORMAL'),
  set: (value: string) => {
    replacePrimaryAction({ type: 'SET_PRIORITY', priority: value as 'LOW' | 'NORMAL' | 'HIGH' | 'URGENT' });
  },
});

const statusCategory = computed({
  get: () => (form.value.actions[0]?.type === 'SET_STATUS_CATEGORY' ? form.value.actions[0].category : 'OPEN'),
  set: (value: string) => {
    replacePrimaryAction({ type: 'SET_STATUS_CATEGORY', category: value as 'OPEN' });
  },
});

const noteText = computed({
  get: () => (form.value.actions[0]?.type === 'ADD_INTERNAL_NOTE' && form.value.actions[0].note.source === 'TEXT' ? form.value.actions[0].note.text : ''),
  set: (text: string) => {
    replacePrimaryAction({ type: 'ADD_INTERNAL_NOTE', note: { source: 'TEXT', text } });
  },
});

const noticeTemplate = computed({
  get: () => (form.value.actions[0]?.type === 'SEND_CUSTOMER_NOTICE' ? form.value.actions[0].template : ''),
  set: (template: string) => {
    replacePrimaryAction({ type: 'SEND_CUSTOMER_NOTICE', template });
  },
});

const eventOptions = computed(() => AUTOMATION_EVENTS.map((event) => ({ value: event, label: t(`config.automations.trigger.event.${event}`) })));
const categoryOptions = computed(() =>
  STATUS_CATEGORIES.map((value) => ({
    value,
    label: t(`config.automations.statusCategory.${value}`),
  })),
);
const timeScopeOptions = computed(() => {
  const scope = form.value.trigger.kind === 'TIME' ? form.value.trigger.statusScope : 'any';
  const categories =
    scope === 'CLOSED' ? [...TIME_RULE_STATUS_CATEGORIES, 'CLOSED'] : [...TIME_RULE_STATUS_CATEGORIES];
  return [
    { value: 'any', label: t('config.automations.editor.timeScopeAny') },
    ...categories.map((value) => ({
      value,
      label: t(`config.automations.statusCategory.${value}`),
    })),
  ];
});

async function submit(): Promise<void> {
  const issue = ruleDraftValidationIssue(form.value);
  if (busy.value || issue !== undefined) {
    notice.value = issue === undefined ? undefined : t(`config.automations.editor.validation.${issue}`);
    return;
  }
  busy.value = true;
  notice.value = undefined;
  try {
    const outcome =
      props.ruleId === undefined
        ? await props.actions.create(form.value)
        : await props.actions.update(props.ruleId, form.value, props.version ?? 1);
    if (!outcome.ok) notice.value = t(problemMessageKey(outcome.code ?? 'UNKNOWN', (key) => te(key)));
    else emit('done');
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <form
    class="rule-editor"
    data-part="automation-rule-editor"
    @submit.prevent="submit"
  >
    <UiInput
      v-model="form.name"
      :label="t('config.automations.editor.name')"
      data-part="automation-rule-name"
    />
    <UiSelect
      v-model="triggerKind"
      :label="t('config.automations.editor.triggerKind')"
      :options="[
        { value: 'EVENT', label: t('config.automations.editor.triggerEvent') },
        { value: 'TIME', label: t('config.automations.editor.triggerTime') },
      ]"
    />
    <UiSelect
      v-if="triggerKind === 'EVENT'"
      v-model="eventValue"
      :label="t('config.automations.editor.event')"
      :options="eventOptions"
    />
    <template v-else>
      <UiInput
        v-model="timeAmount"
        :label="t('config.automations.editor.timeAmount')"
        inputmode="numeric"
      />
      <UiSelect
        v-model="timeUnit"
        :label="t('config.automations.editor.timeUnit')"
        :options="[
          { value: 'MINUTES', label: t('config.automations.trigger.timeUnit.MINUTES', { count: 1 }) },
          { value: 'HOURS', label: t('config.automations.trigger.timeUnit.HOURS', { count: 1 }) },
          { value: 'DAYS', label: t('config.automations.trigger.timeUnit.DAYS', { count: 1 }) },
        ]"
      />
      <UiSelect
        v-model="timeScope"
        data-part="automation-time-scope"
        :label="t('config.automations.editor.timeScope')"
        :options="timeScopeOptions"
      />
    </template>
    <UiSelect
      v-model="actionType"
      :label="t('config.automations.editor.action')"
      :options="[
        { value: 'SET_PRIORITY', label: t('config.automations.editor.actionSetPriority') },
        { value: 'SET_STATUS_CATEGORY', label: t('config.automations.editor.actionSetStatus') },
        { value: 'ADD_INTERNAL_NOTE', label: t('config.automations.editor.actionNote') },
        { value: 'SEND_CUSTOMER_NOTICE', label: t('config.automations.editor.actionNotice') },
      ]"
    />
    <UiSelect
      v-if="actionType === 'SET_PRIORITY'"
      v-model="priority"
      :label="t('config.automations.editor.priority')"
      :options="['LOW', 'NORMAL', 'HIGH', 'URGENT'].map((value) => ({ value, label: t(`tickets.priority.${value}`) }))"
    />
    <UiSelect
      v-else-if="actionType === 'SET_STATUS_CATEGORY'"
      v-model="statusCategory"
      :label="t('config.automations.editor.statusCategory')"
      :options="categoryOptions"
    />
    <UiInput
      v-else-if="actionType === 'ADD_INTERNAL_NOTE'"
      v-model="noteText"
      :label="t('config.automations.editor.noteText')"
      multiline
    />
    <UiInput
      v-else-if="actionType === 'SEND_CUSTOMER_NOTICE'"
      v-model="noticeTemplate"
      :label="t('config.automations.editor.noticeTemplate')"
      multiline
    />
    <UiCheckbox
      v-model="form.stopProcessing"
      :label="t('config.automations.stopProcessing')"
    />
    <UiCheckbox
      v-if="ruleId === undefined"
      v-model="form.enabled"
      :label="t('config.automations.editor.enabledOnCreate')"
    />
    <p
      v-if="notice"
      class="rule-editor__notice"
      role="alert"
    >
      {{ notice }}
    </p>
    <div class="rule-editor__actions">
      <UiButton
        type="button"
        variant="secondary"
        @click="emit('cancel')"
      >
        {{ t('common.cancel') }}
      </UiButton>
      <UiButton
        type="submit"
        :busy="busy"
      >
        {{ t('common.save') }}
      </UiButton>
    </div>
  </form>
</template>

<style scoped>
.rule-editor {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
  max-width: 40rem;
}
.rule-editor__actions {
  display: flex;
  gap: var(--space-3);
  justify-content: flex-end;
}
.rule-editor__notice {
  margin: 0;
  color: var(--color-danger);
}
</style>
