<script setup lang="ts">
import { computed, nextTick, useTemplateRef } from 'vue';
import type { AutomationCondition, AutomationConditions, CustomField, ProductAlias } from '@tasuke/sdk';
import { agentsMeFirst } from '../../utils/directory';
import type { Lookup } from '../../utils/directory';
import {
  choiceOrNone,
  CONDITION_FIELDS,
  conditionFieldOptions,
  customerFieldsStanding,
  emptyCondition,
  referenceLabel,
  withReferenced,
  withToChoose,
  type ConditionField,
} from '../../utils/automation-rule-condition-fields';
import {
  conditionCustomFields,
  customFieldChoiceValue,
  customFieldIdOfChoice,
  customFieldOperators,
  emptyCustomFieldCondition,
  type CustomFieldCondition,
} from '../../utils/automation-rule-custom-fields';
import { aliasName } from '../../utils/report-entry-filters';
import { agentMark, personMark, priorityMark, statusMark } from '../../utils/select-marks';
import type { RequestProduct } from '../../utils/internal-request-products';
import UiButton from '../ui/UiButton.vue';
import UiIcon from '../ui/UiIcon.vue';
import UiInput from '../ui/UiInput.vue';
import UiNotice from '../ui/UiNotice.vue';
import UiSelect from '../ui/UiSelect.vue';

/**
 * The conditions of a rule, one line each: the field, the operator and the value. `aliases`: the aliases of the product groups that point at the product (ADR-0116 §14), the only ones an alias condition offers. `aliasesFailed`: their read
 * failed, so an alias the rule names stays as stored, marked as not loaded rather than as gone, and the row says the aliases could not be loaded. `customFields`:
 * the product's custom field catalog (ADR-0118 §13), whose fields a condition may test. `meId`: the logged-in agent, who goes first in the assignee choices (ADR-0134 §3).
 * `measureFirstResponse`: whether the product's SLA measures the first response
 * (ADR-0135 §4); when it does not, a condition on that clock is warned about (never blocked), as it never matches a ticket without the clock. `invalid`: the places
 * (`condition-all-0`) of the conditions that still need a value, which is said at that value. `triggerEvent`: the event the rule runs on; «Equipo de la derivación» (ADR-0149 §2) is offered only for `ESCALATED_TO_TEAM`, «Producto de la solicitud» (ADR-0151 §2) only for `INTERNAL_REQUEST_OPENED`, among `products`, and «Estado del ticket de origen» (ADR-0154 §4) only for `ORIGIN_TICKET_ENDED`.
 */
const props = withDefaults(defineProps<{ modelValue: AutomationConditions; lookup: Lookup; aliases?: readonly ProductAlias[]; aliasesFailed?: boolean; customFields?: readonly CustomField[]; meId?: string; measureFirstResponse?: boolean; invalid?: readonly string[]; triggerEvent?: string; products?: readonly RequestProduct[] }>(), {
  triggerEvent: undefined,
  products: undefined,
  aliases: () => [],
  aliasesFailed: false,
  customFields: () => [],
  measureFirstResponse: true,
  invalid: () => [],
});
const emit = defineEmits<{ 'update:modelValue': [AutomationConditions] }>();
const { t, locale } = useI18n();

const patch = (part: Partial<AutomationConditions>): void => {
  emit('update:modelValue', { all: props.modelValue.all, any: props.modelValue.any, ...part });
};

const replace = (group: 'all' | 'any', index: number, next: AutomationCondition): void => {
  const list = [...props.modelValue[group]];
  list[index] = next;
  patch({ [group]: list });
};

const root = useTemplateRef<HTMLElement>('root');
async function focusOn(...selectors: string[]): Promise<void> {
  await nextTick();
  selectors.map((selector) => root.value?.querySelector<HTMLElement>(selector)).find((found) => found != null)?.focus();
}

/** The new row takes the focus, at its field. */
const add = (group: 'all' | 'any'): void => {
  const index = props.modelValue[group].length;
  patch({ [group]: [...props.modelValue[group], emptyCondition()] });
  void focusOn(`[data-part="condition-${group}-${index}"] select`);
};

/** The button that had the focus goes with its row: the one of the row that takes its place has it next, or the one that adds. */
const remove = (group: 'all' | 'any', index: number): void => {
  patch({ [group]: props.modelValue[group].filter((_, i) => i !== index) });
  void focusOn(`[data-part="condition-${group}-${index}"] [data-part="remove-condition"]`, `[data-part="add-condition-${group}"]`);
};

/** Each clock of the SLA is a field of its own in the list, so its condition fits in one line as the others do. */
const SLA_CLOCKS = [
  { value: 'FIRST_RESPONSE', name: 'tickets.sla.clock.firstResponse' },
  { value: 'RESOLUTION', name: 'tickets.sla.clock.resolution' },
] as const;
const slaChoice = (clock: string): string => `SLA:${clock}`;

const setField = (group: 'all' | 'any', index: number, field: string): void => {
  const customFieldId = customFieldIdOfChoice(field);
  const customField = customFieldId === undefined ? undefined : props.customFields.find((candidate) => candidate.id === customFieldId);
  if (customField !== undefined) return replace(group, index, emptyCustomFieldCondition(customField));
  const clock = SLA_CLOCKS.find((candidate) => slaChoice(candidate.value) === field);
  if (clock !== undefined) {
    const current = props.modelValue[group][index];
    return replace(group, index, { ...(current?.field === 'SLA' ? current : { field: 'SLA', operator: 'IS', value: 'ON_TIME' }), clock: clock.value });
  }
  if (!CONDITION_FIELDS.includes(field as ConditionField)) return;
  let next = emptyCondition(field as ConditionField);
  if (next.field === 'OWNER_TEAM' || next.field === 'ESCALATION_TEAM') {
    const team = props.lookup.teams()[0];
    if (team !== undefined) next = { ...next, value: team.id };
  }
  if (next.field === 'INTERNAL_REQUEST_PRODUCT') {
    const product = props.products?.[0];
    if (product !== undefined) next = { ...next, value: product.id };
  }
  if (next.field === 'TICKET_TAG' || next.field === 'COMPANY_TAG') {
    const tag = props.lookup.activeTags()[0];
    if (tag !== undefined) next = { ...next, value: tag.id };
  }
  if (next.field === 'ALIAS') {
    const alias = props.aliases[0];
    if (alias !== undefined) next = { ...next, value: alias.id };
  }
  if (next.field === 'STATUS') {
    const status = props.lookup.statuses().find((row) => !row.archived);
    if (status !== undefined) next = { ...next, value: status.id };
  }
  replace(group, index, next);
};

const operatorOptions = [
  { value: 'IS', label: t('config.automations.conditions.operator.IS') },
  { value: 'IS_NOT', label: t('config.automations.conditions.operator.IS_NOT') },
];
/** ADR-0091 §5: a tag condition reads «tiene» / «no tiene» (the API's IS / IS_NOT). */
const tagOperatorOptions = [
  { value: 'IS', label: t('config.automations.conditions.operatorHas.IS') },
  { value: 'IS_NOT', label: t('config.automations.conditions.operatorHas.IS_NOT') },
];
const isTagField = (field: string): boolean => field === 'TICKET_TAG' || field === 'COMPANY_TAG';
const tagOptions = computed(() => props.lookup.activeTags().map((tag) => ({ value: tag.id, label: tag.name })));

const channelOptions = ['WEB', 'EMAIL', 'API', 'INTERNAL'].map((value) => ({ value, label: t(`tickets.activity.source.${value}`) }));
const originOptions = ['NEW', 'FOLLOW_UP', 'SPLIT', 'MOVED', 'IMPORTED'].map((value) => ({ value, label: t(`config.automations.conditions.origin.${value}`) }));
const priorityOptions = ['LOW', 'NORMAL', 'HIGH', 'URGENT'].map((value) => ({ value, label: t(`tickets.priority.${value}`), mark: priorityMark(value) }));
const categoryOptions = ['NEW', 'OPEN', 'WAITING_CUSTOMER', 'ON_HOLD', 'SOLVED', 'CLOSED'].map((value) => ({
  value,
  label: t(`config.automations.statusCategory.${value}`),
  mark: statusMark(value),
}));
const originStateOptions = ['SOLVED', 'CLOSED', 'DISCARDED'].map((value) => ({ value, label: t(`config.automations.conditions.originState.${value}`) }));
const slaValueOptions = ['ON_TIME', 'AT_RISK', 'BREACHED', 'PAUSED', 'MET', 'STOPPED'].map((value) => ({
  value,
  label: t(`config.automations.conditions.sla.${value}`),
}));

const topicOptions = computed(() =>
  props.lookup.activeTopics().map((topic) => ({
    value: topic.id,
    label: (props.lookup.topicPath(topic.id) ?? [topic.name]).join(' › '),
  })),
);
const productOptions = computed(() => (props.products ?? []).map((product) => ({ value: product.id, label: product.name })));
const teamOptions = computed(() => props.lookup.teams().map((team) => ({ value: team.id, label: team.name })));
const agentOptions = computed(() => [
  { value: '', label: t('config.automations.conditions.unassigned'), mark: agentMark(undefined) },
  ...agentsMeFirst(props.lookup.assignableAgents(), props.meId).map((agent) => ({ value: agent.id, label: agent.displayName, mark: personMark(agent) })), // ADR-0121 §4: a VIEWER is never the assignee; ADR-0134 §3: the logged-in agent first
]);
const companyOptions = computed(() => [
  { value: '', label: t('config.automations.conditions.noCompany') },
  ...props.lookup.companies().map((company) => ({ value: company.id, label: company.name })),
]);
const statusOptions = computed(() =>
  props.lookup
    .statuses()
    .filter((status) => !status.archived)
    .map((status) => ({ value: status.id, label: status.name, mark: statusMark(status.category) }))
    .sort((a, b) => a.label.localeCompare(b.label)),
);

/** ADR-0116 §14: each alias by its label and its group, unavailable ones marked (a rule may still name one); an alias the product no longer has reads as unavailable. */
const aliasOptions = computed(() => props.aliases.map((alias) => ({ value: alias.id, label: aliasName(alias, t) })));
const heldAlias = (): string => t(props.aliasesFailed ? 'config.automations.editor.aliasNotLoaded' : 'config.automations.editor.referenceMissing');

/** A status, topic or agent the rule still names after it was archived or deactivated stays selected with a mark (ADR-0085). */
const heldProduct = (): string => t('config.automations.editor.referenceMissing');
const held = (kind: 'status' | 'topic' | 'agent' | 'tag') => (id: string): string => referenceLabel(props.lookup, kind, id, t);

/** What the value of a row still needs, said at its control. */
const valueError = (group: 'all' | 'any', index: number): string | undefined => {
  if (!props.invalid.includes(`condition-${group}-${index}`)) return undefined;
  // ADR-0149 §2: the team of the escalation of a rule that does not run on an escalation to a team says so, not that its value is missing.
  const askedWrongly = props.modelValue[group][index]?.field === 'ESCALATION_TEAM' && props.triggerEvent !== 'ESCALATED_TO_TEAM';
  const askedProductWrongly = props.modelValue[group][index]?.field === 'INTERNAL_REQUEST_PRODUCT' && props.triggerEvent !== 'INTERNAL_REQUEST_OPENED';
  const askedStateWrongly = props.modelValue[group][index]?.field === 'ORIGIN_TICKET_STATE' && props.triggerEvent !== 'ORIGIN_TICKET_ENDED';
  return t(`config.automations.editor.validation.${askedWrongly ? 'escalationTeamTrigger' : askedProductWrongly ? 'internalRequestProductTrigger' : askedStateWrongly ? 'originStateTrigger' : 'condition'}`);
};

const rowKey = (group: 'all' | 'any', index: number): string => `${group}-${index}`;

/** ADR-0118 §13: the custom fields a condition may test, with any the rule already names (archived since) kept and marked. */
const heldCustomFieldIds = computed(() => [...props.modelValue.all, ...props.modelValue.any].flatMap((condition) => (condition.field === 'CUSTOM_FIELD' ? [condition.fieldId] : [])));
const customFieldChoices = computed(() =>
  conditionCustomFields(props.customFields, heldCustomFieldIds.value).map((field) => ({
    value: customFieldChoiceValue(field.id),
    label: field.archived ? t('config.automations.editor.referenceArchived', { name: field.label }) : field.label,
  })),
);
const fieldOptions = (condition: AutomationCondition) => {
  const fixed = conditionFieldOptions(t, props.aliases.length > 0 || condition.field === 'ALIAS', props.triggerEvent === 'ESCALATED_TO_TEAM' || condition.field === 'ESCALATION_TEAM', props.triggerEvent === 'INTERNAL_REQUEST_OPENED' || condition.field === 'INTERNAL_REQUEST_PRODUCT', props.triggerEvent === 'ORIGIN_TICKET_ENDED' || condition.field === 'ORIGIN_TICKET_STATE').flatMap<{ value: string; label: string }>((option) =>
    option.value === 'SLA' ? SLA_CLOCKS.map(({ value, name }) => ({ value: slaChoice(value), label: t('config.automations.conditions.slaField', { clock: t(name).toLocaleLowerCase(locale.value) }) })) : [option],
  );
  const custom = withReferenced(customFieldChoices.value, condition.field === 'CUSTOM_FIELD' ? customFieldChoiceValue(condition.fieldId) : undefined, () => t('config.automations.editor.referenceMissing'));
  return [...fixed, ...custom];
};
const fieldValue = (condition: AutomationCondition): string => {
  if (condition.field === 'CUSTOM_FIELD') return customFieldChoiceValue(condition.fieldId);
  return condition.field === 'SLA' ? slaChoice(condition.clock) : condition.field;
};
const customFieldOf = (condition: CustomFieldCondition): CustomField | undefined => props.customFields.find((field) => field.id === condition.fieldId);
const customOperatorOptions = (condition: CustomFieldCondition) => {
  const field = customFieldOf(condition);
  const operators = field === undefined ? [condition.operator] : customFieldOperators(field.type);
  return operators.map((operator) => ({ value: operator, label: t(`config.automations.conditions.customOperator.${operator}`) }));
};
const customOptionChoices = (condition: CustomFieldCondition) => {
  const options = (customFieldOf(condition)?.options ?? []).map((option) => ({ value: option.value, label: option.label }));
  return withReferenced(options, String(condition.value), (value) => value);
};
/** ADR-0145 §1: «Faltan» or «Completos», in place of the operator and the value of the other conditions. */
const customerFieldsOptions = (['MISSING', 'COMPLETE'] as const).map((value) => ({ value, label: t(`config.automations.conditions.customerFields.${value}`) }));
const checkboxOptions = [
  { value: 'true', label: t('config.automations.conditions.checked') },
  { value: 'false', label: t('config.automations.conditions.unchecked') },
];
/** A number as typed: a text that is not one stays NaN, which the validation of the rule names, never a silent 0. */
const numberOf = (text: string): number => (text.trim() === '' ? Number.NaN : Number(text));
const customValueKind = (condition: CustomFieldCondition): 'options' | 'text' | 'checkbox' | 'number' => {
  const field = customFieldOf(condition);
  if (field === undefined) return typeof condition.value === 'number' ? 'number' : typeof condition.value === 'boolean' ? 'checkbox' : 'text';
  if (field.type === 'CHECKBOX') return 'checkbox';
  if (field.type === 'NUMBER') return 'number';
  return field.source === 'HOST' ? 'text' : 'options';
};
</script>

<template>
  <div
    ref="root"
    class="conditions"
    data-part="automation-conditions"
  >
    <UiNotice
      v-if="modelValue.all.length === 0 && modelValue.any.length === 0"
      tone="fact"
      data-part="every-ticket"
    >
      {{ t('config.automations.conditions.everyTicket') }}
    </UiNotice>
    <section
      v-for="group in ['all', 'any'] as const"
      :key="group"
      class="conditions__group"
    >
      <h3 class="conditions__heading">{{ t(`config.automations.conditions.${group}`) }}</h3>
      <p
        v-if="group === 'all' && modelValue.all.length === 0 && modelValue.any.length > 0"
        class="conditions__hint"
      >
        {{ t('config.automations.conditions.none') }}
      </p>
      <div
        v-for="(condition, index) in modelValue[group]"
        :key="rowKey(group, index)"
        class="conditions__row"
        role="group"
        :aria-label="t(`config.automations.conditions.row.${group}`, { n: index + 1 })"
        :data-part="`condition-${group}-${index}`"
      >
        <UiSelect
          :model-value="fieldValue(condition)"
          :label="t('config.automations.conditions.fieldLabel')"
          hide-label
          :options="fieldOptions(condition)"
          @update:model-value="(field) => setField(group, index, field)"
        />
        <template v-if="condition.field === 'CUSTOM_FIELD'">
          <UiSelect
            :model-value="condition.operator"
            :label="t('config.automations.conditions.operatorLabel')"
            hide-label
            :options="customOperatorOptions(condition)"
            @update:model-value="(operator) => replace(group, index, { ...condition, operator: operator as CustomFieldCondition['operator'] })"
          />
          <UiSelect
            v-if="customValueKind(condition) === 'options'"
            :model-value="String(condition.value)"
            :label="t('config.automations.conditions.valueLabel')"
            hide-label
            :options="customOptionChoices(condition)"
            :error="valueError(group, index)"
            @update:model-value="(value) => replace(group, index, { ...condition, value })"
          />
          <UiSelect
            v-else-if="customValueKind(condition) === 'checkbox'"
            :model-value="String(condition.value)"
            :label="t('config.automations.conditions.valueLabel')"
            hide-label
            :options="checkboxOptions"
            @update:model-value="(value) => replace(group, index, { ...condition, value: value === 'true' })"
          />
          <UiInput
            v-else-if="customValueKind(condition) === 'number'"
            :model-value="Number.isFinite(condition.value) ? String(condition.value) : ''"
            type="number"
            :label="t('config.automations.conditions.valueLabel')"
            hide-label
            :error="valueError(group, index)"
            @update:model-value="(value) => replace(group, index, { ...condition, value: numberOf(value) })"
          />
          <UiInput
            v-else
            :model-value="String(condition.value)"
            :label="t('config.automations.conditions.valueLabel')"
            hide-label
            :maxlength="100"
            :error="valueError(group, index)"
            @update:model-value="(value) => replace(group, index, { ...condition, value })"
          />
        </template>
        <UiSelect
          v-else-if="condition.field === 'CUSTOMER_REQUIRED_FIELDS'"
          class="conditions__only"
          :model-value="customerFieldsStanding(condition)"
          :label="t('config.automations.conditions.valueLabel')"
          hide-label
          :options="customerFieldsOptions"
          @update:model-value="(value) => replace(group, index, { field: 'CUSTOMER_REQUIRED_FIELDS', operator: 'IS', value: value as 'MISSING' | 'COMPLETE' })"
        />
        <UiSelect
          v-else
          :model-value="condition.operator"
          :label="t('config.automations.conditions.operatorLabel')"
          hide-label
          :options="isTagField(condition.field) ? tagOperatorOptions : operatorOptions"
          @update:model-value="(operator) => replace(group, index, { ...condition, operator: operator as 'IS' | 'IS_NOT' })"
        />
        <UiSelect
          v-if="condition.field === 'TICKET_TAG' || condition.field === 'COMPANY_TAG'"
          :model-value="condition.value"
          :label="t('config.automations.editor.tag')"
          hide-label
          :options="withReferenced(tagOptions, condition.value, held('tag'))"
          :error="valueError(group, index)"
          @update:model-value="(value) => replace(group, index, { ...condition, value })"
        />
        <UiSelect
          v-else-if="condition.field === 'ALIAS'"
          :model-value="condition.value"
          :label="t('config.automations.conditions.field.ALIAS')"
          hide-label
          :options="withReferenced(aliasOptions, condition.value, heldAlias)"
          :error="valueError(group, index)"
          @update:model-value="(value) => replace(group, index, { ...condition, value })"
        />
        <UiSelect
          v-else-if="condition.field === 'CHANNEL'"
          :model-value="condition.value"
          :label="t('config.automations.conditions.valueLabel')"
          hide-label
          :options="channelOptions"
          @update:model-value="(value) => replace(group, index, { ...condition, value: value as 'WEB' | 'EMAIL' | 'API' | 'INTERNAL' })"
        />
        <UiSelect
          v-else-if="condition.field === 'ORIGIN'"
          :model-value="condition.value"
          :label="t('config.automations.conditions.valueLabel')"
          hide-label
          :options="originOptions"
          @update:model-value="(value) => replace(group, index, { ...condition, value: value as 'NEW' | 'FOLLOW_UP' | 'SPLIT' | 'MOVED' | 'IMPORTED' })"
        />
        <UiSelect
          v-else-if="condition.field === 'PRIORITY'"
          :model-value="condition.value"
          :label="t('config.automations.conditions.valueLabel')"
          hide-label
          :options="priorityOptions"
          @update:model-value="(value) => replace(group, index, { ...condition, value: value as 'LOW' | 'NORMAL' | 'HIGH' | 'URGENT' })"
        />
        <UiSelect
          v-else-if="condition.field === 'STATUS_CATEGORY'"
          :model-value="condition.value"
          :label="t('config.automations.conditions.valueLabel')"
          hide-label
          :options="categoryOptions"
          @update:model-value="(value) => replace(group, index, { ...condition, value: value as typeof condition.value })"
        />
        <UiSelect
          v-else-if="condition.field === 'TOPIC'"
          :model-value="choiceOrNone(condition.value)"
          :label="t('config.automations.conditions.valueLabel')"
          hide-label
          :options="withToChoose(withReferenced([{ value: '', label: t('config.automations.conditions.noTopic') }, ...topicOptions], condition.value, held('topic')), condition.value, t('config.automations.editor.chooseTopic'))"
          :error="valueError(group, index)"
          @update:model-value="(value) => replace(group, index, { ...condition, value: value === '' ? null : value })"
        />
        <UiSelect
          v-else-if="condition.field === 'ASSIGNEE'"
          :model-value="condition.value ?? ''"
          :label="t('config.automations.conditions.valueLabel')"
          hide-label
          :options="withReferenced(agentOptions, condition.value, held('agent'))"
          @update:model-value="(value) => replace(group, index, { ...condition, value: value === '' ? null : value })"
        />
        <UiSelect
          v-else-if="condition.field === 'OWNER_TEAM' || condition.field === 'ESCALATION_TEAM'"
          :model-value="condition.value"
          :label="t('config.automations.conditions.valueLabel')"
          hide-label
          :options="teamOptions"
          :error="valueError(group, index)"
          @update:model-value="(value) => replace(group, index, { ...condition, value })"
        />
        <UiSelect
          v-else-if="condition.field === 'INTERNAL_REQUEST_PRODUCT'"
          :model-value="condition.value"
          :label="t('config.automations.conditions.valueLabel')"
          hide-label
          :options="withReferenced(productOptions, condition.value, heldProduct)"
          :error="valueError(group, index)"
          @update:model-value="(value) => replace(group, index, { ...condition, value })"
        />
        <UiSelect
          v-else-if="condition.field === 'ORIGIN_TICKET_STATE'"
          :model-value="condition.value"
          :label="t('config.automations.conditions.valueLabel')"
          hide-label
          :options="originStateOptions"
          :error="valueError(group, index)"
          @update:model-value="(value) => replace(group, index, { ...condition, value: value as typeof condition.value })"
        />
        <UiSelect
          v-else-if="condition.field === 'COMPANY'"
          :model-value="condition.value ?? ''"
          :label="t('config.automations.conditions.valueLabel')"
          hide-label
          :options="companyOptions"
          @update:model-value="(value) => replace(group, index, { ...condition, value: value === '' ? null : value })"
        />
        <UiSelect
          v-else-if="condition.field === 'SLA'"
          :model-value="condition.value"
          :label="t('config.automations.conditions.valueLabel')"
          hide-label
          :options="slaValueOptions"
          @update:model-value="(value) => replace(group, index, { ...condition, value: value as typeof condition.value })"
        />
        <UiSelect
          v-else-if="condition.field === 'STATUS'"
          :model-value="condition.value"
          :label="t('config.automations.conditions.valueLabel')"
          hide-label
          :options="withReferenced(statusOptions, condition.value, held('status'))"
          :error="valueError(group, index)"
          @update:model-value="(value) => replace(group, index, { ...condition, value })"
        />
        <UiButton
          type="button"
          variant="icon"
          data-part="remove-condition"
          :aria-label="t(`config.automations.conditions.removeLabel.${group}`, { n: index + 1 })"
          @click="remove(group, index)"
        >
          <UiIcon name="x" />
        </UiButton>
        <p
          v-if="condition.field === 'CUSTOMER_REQUIRED_FIELDS'"
          class="conditions__hint"
          data-part="customer-fields-hint"
        >
          {{ t('config.automations.conditions.customerFieldsHint') }}
        </p>
        <p
          v-if="condition.field === 'ALIAS' && aliasesFailed"
          class="conditions__warn"
          role="status"
          data-part="aliases-load-failed"
        >
          {{ t('config.automations.editor.aliasesLoadFailed') }}
        </p>
        <p
          v-if="condition.field === 'SLA' && condition.clock === 'FIRST_RESPONSE' && !measureFirstResponse"
          class="conditions__warn"
          role="status"
          data-part="first-response-not-measured"
        >
          {{ t('config.automations.editor.firstResponseNotMeasured') }}
        </p>
      </div>
      <UiButton
        type="button"
        variant="secondary"
        class="conditions__add"
        :data-part="`add-condition-${group}`"
        @click="add(group)"
      >
        {{ t(`config.automations.conditions.${group === 'all' ? 'add' : 'addAny'}`) }}
      </UiButton>
    </section>
  </div>
</template>

<style scoped>
.conditions {
  display: flex;
  flex-direction: column;
  gap: var(--space-5);
}
.conditions__group {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}
.conditions__heading {
  margin: 0;
  font-size: var(--text-sm);
  font-weight: 600;
}
.conditions__hint,
.conditions__warn {
  margin: 0;
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}
.conditions__row {
  display: grid;
  grid-template-columns: minmax(0, 1.5fr) minmax(0, 0.65fr) minmax(0, 1.25fr) var(--tap);
  gap: var(--space-2);
  align-items: start;
}
.conditions__row :deep(.field__control) {
  inline-size: 100%;
  min-block-size: var(--tap);
}
.conditions__row > .conditions__hint,
.conditions__warn {
  grid-column: 1 / -1;
}
/* A condition without an operator: its value takes both places. */
.conditions__row > .conditions__only {
  grid-column: span 2;
}
.conditions__add {
  align-self: flex-start;
}
/* Too narrow for one line: the field and the button that removes it, then what is asked of it. */
@container rule-detail (max-width: 32rem) {
  .conditions__row {
    grid-template-columns: minmax(0, 1fr) minmax(0, 1.6fr) var(--tap);
  }
  .conditions__row > :first-child {
    grid-column: 1 / 3;
  }
  .conditions__row > :nth-child(3) {
    grid-column: 2 / -1;
  }
  .conditions__row > .conditions__only {
    grid-column: 1 / -1;
  }
  .conditions__row > [data-part='remove-condition'] {
    grid-area: 1 / 3;
  }
}
</style>
