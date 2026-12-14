<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, useId, useTemplateRef, watch } from 'vue';
import type { AutomationAction } from '@tasuke/sdk';
import type { AutomationRuleActions } from '../../composables/useAutomationRules';
import { useProductAliases } from '../../composables/useProductAliases';
import { useProductSla } from '../../composables/useProductSla';
import { useTicketFieldCatalog } from '../../composables/useTicketFieldCatalog';
import {
  AUTOMATION_EVENTS,
  TIME_RULE_STATUS_CATEGORIES,
  type RuleDraft,
  type RuleDraftPlace,
  type RuleDraftValidationIssue,
  type TimeStatusScope,
  type TimeUnit,
  draftToTrigger,
  ruleDraftIssues,
} from '../../utils/automation-rule-draft';
import type { StatusDoubt } from '../../utils/automation-status-check';
import type { Lookup } from '../../utils/directory';
import { defaultAutomationAction } from '../../utils/automation-rule-actions';
import { referenceLabel, statusesInCategory, withReferenced } from '../../utils/automation-rule-condition-fields';
import { problemMessageKey } from '../../utils/problem';
import AutomationRuleActionEditor from './AutomationRuleActionEditor.vue';
import AutomationRuleConditionsEditor from './AutomationRuleConditionsEditor.vue';
import AutomationStatusWarning from './AutomationStatusWarning.vue';
import UiButton from '../ui/UiButton.vue';
import UiCheckbox from '../ui/UiCheckbox.vue';
import UiInput from '../ui/UiInput.vue';
import UiNotice from '../ui/UiNotice.vue';
import { statusMark } from '../../utils/select-marks';
import UiSelect from '../ui/UiSelect.vue';

/** Form to create or change one automation rule (ADR-0085 §7): trigger, conditions, actions, stop flag. */
const props = defineProps<{
  draft: RuleDraft;
  productId: string;
  lookup: Lookup;
  /** The rule being changed and the version it was read at; absent for a new rule. */
  editing?: { ruleId: string; version: number };
  actions: AutomationRuleActions;
  /** ADR-0134 §3: the logged-in agent, who goes first in the agent choices of the conditions and the actions. */
  meId?: string;
}>();
/** `update:dirty`: whether the form holds changes that were not saved. */
const emit = defineEmits<{ done: []; cancel: []; 'update:dirty': [dirty: boolean] }>();
const { t, te } = useI18n();
// ADR-0116 §14: the alias condition offers the aliases of the product groups that point at this product.
const { aliases, status: aliasesStatus } = useProductAliases(computed(() => props.productId));
// ADR-0118 §13: the product's custom fields, for the conditions and the placeholders of the templates; none while (or if) the catalog cannot be read.
const fieldCatalog = useTicketFieldCatalog(computed(() => props.productId));
const customFields = computed(() => fieldCatalog.value?.fields ?? []);
// ADR-0135 §4: whether the product's SLA measures the first response, for the warning on a condition about its clock; measured while (or if) it cannot be read.
const measureFirstResponse = useProductSla(computed(() => props.productId));

const cloneDraft = (draft: RuleDraft): RuleDraft => JSON.parse(JSON.stringify(draft)) as RuleDraft;
const form = ref<RuleDraft>(cloneDraft(props.draft));
/** What was opened, to tell whether anything changed: a change that was undone is none. */
const opened = JSON.stringify(form.value);
const saved = ref(false);
const dirty = computed(() => !saved.value && JSON.stringify(form.value) !== opened);
watch(dirty, (unsaved) => emit('update:dirty', unsaved), { flush: 'sync' });
onBeforeUnmount(() => emit('update:dirty', false));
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

/**
 * What the admin typed, as a number: only whole decimal digits count (the contract takes an integer, the API at least 1), so «1.5», «1e2», «0x10» or an
 * empty field stay NaN and the validation names them, never a silent 1 or another reading of the text.
 */
const WHOLE_NUMBER = /^\d+$/;
const timeAmount = computed({
  get: () => {
    if (form.value.trigger.kind !== 'TIME') return '';
    const amount = form.value.trigger.amount;
    return Number.isNaN(amount) ? '' : String(amount);
  },
  set: (raw: string) => {
    if (form.value.trigger.kind !== 'TIME') return;
    form.value.trigger = { ...form.value.trigger, amount: WHOLE_NUMBER.test(raw.trim()) ? Number(raw.trim()) : Number.NaN };
  },
});

const timeUnit = computed({
  get: () => (form.value.trigger.kind === 'TIME' ? form.value.trigger.unit : 'DAYS'),
  set: (unit: string) => {
    if (form.value.trigger.kind !== 'TIME') return;
    form.value.trigger = { ...form.value.trigger, unit: unit as TimeUnit };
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

const timeStatusId = computed({
  get: () => (form.value.trigger.kind === 'TIME' ? form.value.trigger.statusId ?? '' : ''),
  set: (statusId: string) => {
    if (form.value.trigger.kind !== 'TIME') return;
    form.value.trigger = { ...form.value.trigger, statusId: statusId === '' ? null : statusId };
  },
});

const scopeOf = (trigger: typeof form.value.trigger): string | undefined => (trigger.kind === 'TIME' ? trigger.statusScope : undefined);
const timeStatusOptions = computed(() => {
  if (form.value.trigger.kind !== 'TIME' || form.value.trigger.statusScope === 'any') return [];
  return withReferenced(
    [{ value: '', label: t('config.automations.editor.timeStatusAnyInCategory') }, ...statusesInCategory(props.lookup, form.value.trigger.statusScope)].map((option) => ({ ...option, mark: statusMark(scopeOf(form.value.trigger)) })),
    form.value.trigger.statusId,
    (id) => referenceLabel(props.lookup, 'status', id, t),
  );
});

const eventOptions = computed(() => AUTOMATION_EVENTS.map((event) => ({ value: event, label: t(`config.automations.trigger.event.${event}`) })));
const timeScopeOptions = computed(() => {
  const scope = form.value.trigger.kind === 'TIME' ? form.value.trigger.statusScope : 'any';
  const categories =
    scope === 'CLOSED' ? [...TIME_RULE_STATUS_CATEGORIES, 'CLOSED'] : [...TIME_RULE_STATUS_CATEGORIES];
  return [
    { value: 'any', label: t('config.automations.editor.timeScopeAny') },
    ...categories.map((value) => ({
      value,
      label: t(`config.automations.statusCategory.${value}`),
      mark: statusMark(value),
    })),
  ];
});

/**
 * A client-side key per action, in the order of `form.actions`. Removing an action from the middle must not hand its editor, with whatever it holds of its
 * own, to the action that slides into its place, so the list is keyed by these, never by position. They live beside the draft and never reach what is saved.
 * The invariant (one unique key per action) holds whoever changes the list: add and remove move the key of the very action first, and any other change of
 * the length (a reset or a reload of the draft) is reconciled from the end, with fresh keys only, so a key is never missing or repeated.
 */
let nextActionKey = 0;
const newActionKey = (): number => nextActionKey++;
const actionKeys = ref<number[]>([]);
watch(
  () => form.value.actions.length,
  (length) => {
    const keys = actionKeys.value;
    if (keys.length > length) actionKeys.value = keys.slice(0, length);
    else if (keys.length < length) actionKeys.value = [...keys, ...Array.from({ length: length - keys.length }, newActionKey)];
  },
  { immediate: true, flush: 'sync' },
);

const setAction = (index: number, action: AutomationAction): void => {
  const next = [...form.value.actions];
  next[index] = action;
  form.value.actions = next;
};

// The keys move before the actions, so the reconciliation above finds them already in step.
const addAction = (): void => {
  actionKeys.value = [...actionKeys.value, newActionKey()];
  form.value.actions = [...form.value.actions, defaultAutomationAction('SET_PRIORITY')];
};

const removeAction = (index: number): void => {
  if (form.value.actions.length <= 1) return;
  actionKeys.value = actionKeys.value.filter((_, i) => i !== index);
  form.value.actions = form.value.actions.filter((_, i) => i !== index);
};

/**
 * What the rule still needs is said from the first try to save on, each issue at its field, and goes away as its field is put right. Once nothing is left the form is quiet
 * again until the next try, so a field emptied on the way to another text is not an error.
 */
const attempted = ref(false);
const issues = computed(() => (attempted.value ? ruleDraftIssues(form.value) : []));
watch(issues, (left) => {
  if (left.length === 0) attempted.value = false;
});
const issuesAt = (place: RuleDraftPlace): RuleDraftValidationIssue[] => issues.value.filter((found) => found.place === place).map((found) => found.issue);
const errorAt = (place: RuleDraftPlace): string | undefined => {
  const [issue] = issuesAt(place);
  return issue === undefined ? undefined : t(`config.automations.editor.validation.${issue}`);
};
const actionsErrorId = useId();
const formElement = useTemplateRef<HTMLFormElement>('formElement');
/** The first control to put right, in the order of the form; `data-invalid` marks a part whose error belongs to no single control. */
async function focusFirstIssue(): Promise<void> {
  await nextTick();
  formElement.value?.querySelector<HTMLElement>('[aria-invalid="true"], [data-invalid] input, [data-invalid] button')?.focus();
}

/** What the administrator is warned about before saving (ADR-0144 §4); the words stay while the dialog closes. */
const doubt = ref<StatusDoubt>();
const warning = ref(false);
let gone = false;
onBeforeUnmount(() => (gone = true));
async function statusDoubt(): Promise<StatusDoubt | undefined> {
  const { trigger, conditions, actions } = form.value;
  // A status archived since is refused when saving, with its own words: a warning about the flow would only be in the way.
  if (actions.some((action) => action.type === 'SET_STATUS' && props.lookup.status(action.statusId)?.archived !== false)) return undefined;
  return props.actions.checkStatus({ trigger: draftToTrigger(trigger), conditions, actions });
}

async function submit(): Promise<void> {
  if (busy.value) return;
  notice.value = undefined;
  if (ruleDraftIssues(form.value).length > 0) {
    attempted.value = true;
    await focusFirstIssue();
    return;
  }
  busy.value = true;
  const checked = JSON.stringify(form.value);
  let edited: boolean;
  try {
    const found = await statusDoubt();
    if (gone) return; // another product, or the list, took the place of the editor: nothing is saved behind it
    edited = JSON.stringify(form.value) !== checked;
    if (found === undefined && !edited) await save();
    else if (found !== undefined && !edited) {
      doubt.value = found;
      warning.value = true;
    }
  } finally {
    busy.value = false;
  }
  if (edited) await submit(); // edited meanwhile: what is saved is what was validated and checked
}

/** ADR-0144 §4: the warning never blocks. */
async function saveAnyway(): Promise<void> {
  warning.value = false;
  if (busy.value) return;
  busy.value = true;
  try {
    await save();
  } finally {
    busy.value = false;
  }
}

async function save(): Promise<void> {
  const outcome =
    props.editing === undefined
      ? await props.actions.create(form.value)
      : await props.actions.update(props.editing.ruleId, form.value, props.editing.version);
  if (!outcome.ok) notice.value = t(problemMessageKey(outcome.code ?? 'UNKNOWN', (key) => te(key)));
  else {
    saved.value = true;
    emit('done');
  }
}
</script>

<template>
  <form
    ref="formElement"
    class="rule-editor"
    novalidate
    data-part="automation-rule-editor"
    @submit.prevent="submit"
  >
    <UiInput
      v-model="form.name"
      :label="t('config.automations.editor.name')"
      :error="errorAt('name')"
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
      data-part="automation-event"
      :label="t('config.automations.editor.event')"
      :options="eventOptions"
    />
    <template v-else>
      <UiInput
        v-model="timeAmount"
        data-part="automation-time-amount"
        :label="t('config.automations.editor.timeAmount')"
        :error="errorAt('timeAmount')"
        inputmode="numeric"
      />
      <UiSelect
        v-model="timeUnit"
        data-part="automation-time-unit"
        :label="t('config.automations.editor.timeUnit')"
        :options="[
          { value: 'MINUTES', label: t('config.automations.editor.timeUnitOption.MINUTES') },
          { value: 'HOURS', label: t('config.automations.editor.timeUnitOption.HOURS') },
          { value: 'DAYS', label: t('config.automations.editor.timeUnitOption.DAYS') },
        ]"
      />
      <UiSelect
        v-model="timeScope"
        data-part="automation-time-scope"
        :label="t('config.automations.editor.timeScope')"
        :options="timeScopeOptions"
        :error="errorAt('timeScope')"
      />
      <UiSelect
        v-if="form.trigger.kind === 'TIME' && form.trigger.statusScope !== 'any' && timeStatusOptions.length > 0"
        v-model="timeStatusId"
        data-part="automation-time-status"
        :label="t('config.automations.editor.timeStatus')"
        :options="timeStatusOptions"
      />
    </template>

    <AutomationRuleConditionsEditor
      v-model="form.conditions"
      :lookup="lookup"
      :aliases="aliases"
      :aliases-failed="aliasesStatus === 'error'"
      :custom-fields="customFields"
      :me-id="meId"
      :measure-first-response="measureFirstResponse"
      :invalid="issues.map((found) => found.place)"
    />

    <div
      class="rule-editor__actions-block"
      data-part="automation-actions"
    >
      <h3 class="rule-editor__subheading">{{ t('config.automations.editor.actionsHeading') }}</h3>
      <AutomationRuleActionEditor
        v-for="(action, index) in form.actions"
        :key="actionKeys[index]"
        :model-value="action"
        :index="index"
        :lookup="lookup"
        :product-id="productId"
        :removable="form.actions.length > 1"
        :trigger-event="form.trigger.kind === 'EVENT' ? form.trigger.event : undefined"
        :custom-fields="customFields"
        :me-id="meId"
        :issues="issuesAt(`action-${index}`)"
        @update:model-value="(value) => setAction(index, value)"
        @remove="removeAction(index)"
      />
      <p
        v-if="errorAt('actions')"
        :id="actionsErrorId"
        class="rule-editor__error"
        data-part="error"
      >
        {{ errorAt('actions') }}
      </p>
      <div
        class="rule-editor__action-buttons"
        :data-invalid="errorAt('actions') ? '' : undefined"
      >
        <UiButton
          type="button"
          variant="secondary"
          data-part="add-action"
          :aria-describedby="errorAt('actions') ? actionsErrorId : undefined"
          @click="addAction"
        >
          {{ t('config.automations.editor.addAction') }}
        </UiButton>
      </div>
    </div>

    <UiCheckbox
      v-model="form.stopProcessing"
      :label="t('config.automations.stopProcessing')"
    />
    <UiCheckbox
      v-if="editing === undefined"
      v-model="form.enabled"
      :label="t('config.automations.editor.enabledOnCreate')"
    />
    <UiNotice
      v-if="notice"
      tone="error"
      class="rule-editor__notice"
    >
      {{ notice }}
    </UiNotice>
    <div class="rule-editor__actions">
      <UiButton
        type="button"
        variant="secondary"
        data-part="automation-cancel"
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
  <!-- Outside the form: its own submit must never save the rule twice. -->
  <AutomationStatusWarning
    :open="warning"
    :doubt="doubt"
    :submit-label="t('config.automations.statusWarning.saveAnyway')"
    @proceed="saveAnyway"
    @close="warning = false"
  />
</template>

<style scoped>
.rule-editor {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
  max-width: 40rem;
}
.rule-editor__subheading {
  margin: 0;
  font-size: var(--text-sm);
  font-weight: 600;
}
.rule-editor__actions-block {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}
.rule-editor__action-buttons {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-3);
}
.rule-editor__actions {
  display: flex;
  gap: var(--space-3);
  justify-content: flex-end;
}
.rule-editor__error {
  margin: 0;
  font-size: var(--text-sm);
  font-weight: 600;
}
</style>
