<script setup lang="ts">
import { computed, onMounted, ref, useId } from 'vue';
import { automationNoticePlaceholdersFor } from '@tasuke/sdk';
import type { AutomationAction, AutomationNoticePlaceholder, CustomField } from '@tasuke/sdk';
import { agentsMeFirst } from '../../utils/directory';
import type { Lookup } from '../../utils/directory';
import { refusesCustomerNotice } from '../../utils/automation-rule-draft';
import type { RuleDraftValidationIssue } from '../../utils/automation-rule-draft';
import { noteTextFields, noticeTextFields } from '../../utils/automation-rule-custom-fields';
import type { TextField } from '../../utils/automation-rule-custom-fields';
import { ACTION_GROUPS, startingAction } from '../../utils/automation-rule-actions';
import { customerSees } from '../../utils/automation-rule-sentence';
import { choiceOrNone, referenceLabel, withReferenced, withToChoose } from '../../utils/automation-rule-condition-fields';
import { statusGroups } from '../../utils/product-config';
import { agentMark, personMark, priorityMark, statusMark } from '../../utils/select-marks';
import { STATUS_CATEGORIES } from '../../utils/ticket-query';
import AutomationRuleText from './AutomationRuleText.vue';
import UiButton from '../ui/UiButton.vue';
import UiCheckbox from '../ui/UiCheckbox.vue';
import UiIcon from '../ui/UiIcon.vue';
import UiInput from '../ui/UiInput.vue';
import UiSelect from '../ui/UiSelect.vue';

/**
 * The detail of one action of a rule. `removable`: the rule has more than one action, so this one may be taken away (a rule keeps at least one). `movable`: the ways it can go in the order of the actions. `triggerEvent`: the event the rule runs on,
 * `undefined` for a time rule; it decides which data of the ticket a customer notice may hold. `customFields`: the product's catalog, whose fields a notice or a note may
 * name (ADR-0118 §13). `productName`: for the example of a notice. `meId`: the logged-in agent, who goes first in the assignee choice (ADR-0134 §3). `issues`: what this action still needs, each said at its control.
 */
const props = defineProps<{ modelValue: AutomationAction; lookup: Lookup; productId: string; productName?: string; index: number; removable?: boolean; movable?: { readonly up: boolean; readonly down: boolean }; triggerEvent?: string; customFields?: readonly CustomField[]; meId?: string; issues?: readonly RuleDraftValidationIssue[] }>();
const emit = defineEmits<{ 'update:modelValue': [AutomationAction]; move: [offset: -1 | 1]; remove: [] }>();
const { t } = useI18n();
const api = useApi();
const agentsErrorId = useId();
/** What is said at a control: the first of the issues it answers for that this action has. */
const errorOf = (...candidates: RuleDraftValidationIssue[]): string | undefined => {
  const found = candidates.find((issue) => props.issues?.includes(issue));
  return found === undefined ? undefined : t(`config.automations.editor.validation.${found}`);
};

const action = computed({
  get: () => props.modelValue,
  set: (value: AutomationAction) => emit('update:modelValue', value),
});

const type = computed({
  get: () => action.value.type,
  set: (value: string) => {
    action.value = startingAction(value, props.lookup);
  },
});

/** ADR-0149 §3, ADR-0151 §3, ADR-0154 §5: no customer notice is offered for a rule by «Se deriva a un equipo», «Se abre una solicitud interna» or «Termina el ticket de origen», unless the action already is one (it stays readable). */
const typeOptions = computed(() =>
  ACTION_GROUPS.flatMap(({ id, types }) => types.filter((value) => value !== 'SEND_CUSTOMER_NOTICE' || !refusesCustomerNotice(props.triggerEvent) || action.value.type === value).map((value) => ({ value, label: t(`config.automations.runs.action.${value}`), group: t(`config.automations.actionGroup.${id}`) }))),
);

const priorityOptions = ['LOW', 'NORMAL', 'HIGH', 'URGENT'].map((value) => ({ value, label: t(`tickets.priority.${value}`), mark: priorityMark(value) }));
const categoryOptions = STATUS_CATEGORIES.map((value) => ({ value, label: t(`config.automations.statusCategory.${value}`), mark: statusMark(value) }));
/** ADR-0144 §4, §6: only active statuses are chosen, by category; one the rule names that was archived since stays, marked (`AUTOMATION_RULE_STATUS_UNAVAILABLE` when saving it). */
const statusOptions = computed(() =>
  statusGroups(props.lookup.statuses()).flatMap(({ category, statuses }) =>
    statuses.filter((status) => !status.archived).map((status) => ({ value: status.id, label: status.name, mark: statusMark(category), group: t(`config.automations.statusCategory.${category}`) })),
  ),
);
const agentOptions = computed(() => [
  { value: '', label: t('config.automations.conditions.unassigned'), mark: agentMark(undefined) },
  ...agentsMeFirst(props.lookup.assignableAgents(), props.meId).map((agent) => ({ value: agent.id, label: agent.displayName, mark: personMark(agent) })), // ADR-0134 §3: the logged-in agent first
]);
const topicOptions = computed(() =>
  props.lookup.activeTopics().map((topic) => ({
    value: topic.id,
    label: (props.lookup.topicPath(topic.id) ?? [topic.name]).join(' › '),
  })),
);
const teamOptions = computed(() => props.lookup.teams().map((team) => ({ value: team.id, label: team.name })));
/** ADR-0091 §5: only active tags are chosen; one the rule names that was archived since stays, marked (the API refuses to save it: `AUTOMATION_RULE_TAG_UNAVAILABLE`). */
const tagOptions = computed(() => props.lookup.activeTags().map((tag) => ({ value: tag.id, label: tag.name })));
const heldTag = (id: string): string => referenceLabel(props.lookup, 'tag', id, t);
const setTag = (tagId: string): void => {
  const current = action.value;
  if (current.type === 'ADD_TICKET_TAG' || current.type === 'REMOVE_TICKET_TAG') action.value = { type: current.type, tagId };
};

/** A topic, status or agent the rule still names after it was archived or deactivated stays selected with a mark (ADR-0085). */
const held = (kind: 'topic' | 'agent' | 'status') => (id: string): string => referenceLabel(props.lookup, kind, id, t);
/** The agents to tick for NOTIFY_AGENTS: the assignable ones (ADR-0121 §4: a rule never notifies a VIEWER), plus any the rule already names that no longer is. */
const notifyAgentChoices = computed(() => {
  const active = props.lookup.assignableAgents().map((agent) => ({ id: agent.id, label: agent.displayName }));
  if (action.value.type !== 'NOTIFY_AGENTS' || action.value.recipients.kind !== 'AGENTS') return active;
  const extra = action.value.recipients.agentIds
    .filter((id) => !active.some((agent) => agent.id === id))
    .map((id) => ({ id, label: referenceLabel(props.lookup, 'agent', id, t) }));
  return [...active, ...extra];
});

/** What a notice may say of its ticket: how it is offered, and the example the preview shows. */
const NOTICE_DATA = {
  'ticket.number': { key: 'ticketNumber', sample: () => t('config.replies.sample.ticket') },
  'product.name': { key: 'productName', sample: () => props.productName ?? t('config.automations.text.field.productName') },
  'contact.firstName': { key: 'contactFirstName', sample: () => t('config.satisfactionSurvey.sample.firstName') },
  'ticket.missingFields': { key: 'ticketMissingFields', sample: () => t('config.automations.text.sample.missingFields') },
  'ticket.missingFieldsLink': { key: 'ticketMissingFieldsLink', sample: () => t('config.automations.text.sample.missingFieldsLink') },
  'ticket.subject': { key: 'ticketSubject', sample: () => t('config.automations.text.sample.subject') },
  'ticket.previousNumber': { key: 'ticketPreviousNumber', sample: () => t('config.automations.text.sample.previousNumber') },
} as const satisfies Record<AutomationNoticePlaceholder, { key: string; sample: () => string }>;
/** The data the API accepts in a notice of this rule (ADR-0085 §3): the subject only when the rule runs on a new ticket. */
const noticeFields = computed((): TextField[] => [
  ...automationNoticePlaceholdersFor(props.triggerEvent).map((name) => ({ name, label: t(`config.automations.text.field.${NOTICE_DATA[name].key}`), sample: NOTICE_DATA[name].sample() })),
  ...noticeTextFields(props.customFields ?? []),
]);
/** ADR-0118 §13: the custom fields the text of a note may name (never one the page reports). */
const noteFields = computed(() => noteTextFields(props.customFields ?? []));

const quickReplies = ref<readonly { id: string; title: string }[]>([]);
const quickRepliesLoadFailed = ref(false);
onMounted(() => {
  void api<{ items: Array<{ id: string; title: string; archived?: boolean }> }>(`/api/canned-responses/managed`, {
    query: { productId: props.productId, scope: 'PRODUCT', includeArchived: true },
  }).then((page) => {
    quickRepliesLoadFailed.value = false;
    quickReplies.value = page.items.filter((item) => item.archived !== true);
  }).catch(() => {
    quickRepliesLoadFailed.value = true;
    quickReplies.value = [];
  });
});

const quickReplyOptions = computed(() => {
  const options = quickReplies.value.map((item) => ({ value: item.id, label: item.title }));
  if (action.value.type !== 'ADD_INTERNAL_NOTE' || action.value.note.source !== 'QUICK_REPLY') return options;
  const selected = action.value.note.quickReplyId;
  if (selected !== '' && !options.some((option) => option.value === selected)) {
    return [...options, { value: selected, label: t('config.automations.editor.quickReplyMissing') }];
  }
  return options;
});

const noteSource = computed({
  get: () => (action.value.type === 'ADD_INTERNAL_NOTE' ? action.value.note.source : 'TEXT'),
  set: (source: string) => {
    if (action.value.type !== 'ADD_INTERNAL_NOTE') return;
    action.value = {
      type: 'ADD_INTERNAL_NOTE',
      note: source === 'QUICK_REPLY'
        ? { source: 'QUICK_REPLY', quickReplyId: quickReplies.value[0]?.id ?? '' }
        : { source: 'TEXT', text: '' },
    };
  },
});

const notifyRecipients = computed({
  get: () => (action.value.type === 'NOTIFY_AGENTS' ? action.value.recipients.kind : 'ASSIGNEE'),
  set: (kind: string) => {
    if (action.value.type !== 'NOTIFY_AGENTS') return;
    if (kind === 'TEAM') {
      const team = props.lookup.teams()[0];
      action.value = { type: 'NOTIFY_AGENTS', recipients: { kind: 'TEAM', teamId: team?.id ?? '' }, text: action.value.text };
      return;
    }
    if (kind === 'AGENTS') {
      action.value = { type: 'NOTIFY_AGENTS', recipients: { kind: 'AGENTS', agentIds: [] }, text: action.value.text };
      return;
    }
    action.value = { type: 'NOTIFY_AGENTS', recipients: { kind: kind as 'ASSIGNEE' | 'OWNER_TEAM' }, text: action.value.text };
  },
});

const toggleNotifyAgent = (agentId: string, on: boolean): void => {
  if (action.value.type !== 'NOTIFY_AGENTS' || action.value.recipients.kind !== 'AGENTS') return;
  const ids = new Set(action.value.recipients.agentIds);
  if (on) ids.add(agentId);
  else ids.delete(agentId);
  action.value = { ...action.value, recipients: { kind: 'AGENTS', agentIds: [...ids] } };
};

const setNotifyTeam = (teamId: string): void => {
  if (action.value.type !== 'NOTIFY_AGENTS') return;
  action.value = { type: 'NOTIFY_AGENTS', recipients: { kind: 'TEAM', teamId }, text: action.value.text };
};

const setNotifyText = (text: string): void => {
  if (action.value.type !== 'NOTIFY_AGENTS') return;
  action.value = { ...action.value, text };
};
</script>

<template>
  <fieldset
    class="action"
    :data-part="`automation-action-${index}`"
  >
    <legend class="action__legend">
      <h2 class="action__title">{{ t('config.automations.editor.actionNumber', { n: index + 1 }) }}</h2>
      <span
        v-if="customerSees([action])"
        class="action__customer"
        data-part="customer-sees"
      ><UiIcon
        name="mail"
        :size="16"
      />{{ t('config.automations.sentence.customerSees') }}</span>
    </legend>
    <div
      v-if="removable || movable?.up || movable?.down"
      class="action__order"
    >
      <UiButton
        v-if="movable?.up"
        type="button"
        variant="quiet"
        data-part="action-move-up"
        @click="emit('move', -1)"
      >
        {{ t('config.automations.moveUp') }}
      </UiButton>
      <UiButton
        v-if="movable?.down"
        type="button"
        variant="quiet"
        data-part="action-move-down"
        @click="emit('move', 1)"
      >
        {{ t('config.automations.moveDown') }}
      </UiButton>
      <UiButton
        v-if="removable"
        type="button"
        variant="quiet"
        data-part="remove-action"
        :aria-label="t('config.automations.editor.removeActionLabel', { n: index + 1 })"
        @click="emit('remove')"
      >
        {{ t('config.automations.editor.removeAction') }}
      </UiButton>
    </div>
    <UiSelect
      v-model="type"
      :label="t('config.automations.editor.action')"
      :options="typeOptions"
    />
    <UiSelect
      v-if="action.type === 'SET_PRIORITY'"
      :model-value="action.priority"
      :label="t('config.automations.editor.priority')"
      :options="priorityOptions"
      @update:model-value="(priority) => (action = { type: 'SET_PRIORITY', priority: priority as 'LOW' | 'NORMAL' | 'HIGH' | 'URGENT' })"
    />
    <UiSelect
      v-else-if="action.type === 'SET_ASSIGNEE'"
      :model-value="choiceOrNone(action.agentId)"
      :label="t('config.automations.editor.assignee')"
      :options="withToChoose(withReferenced(agentOptions, action.agentId, held('agent')), action.agentId, t('config.automations.editor.chooseAgent'))"
      :error="errorOf('assignee')"
      @update:model-value="(agentId) => (action = { type: 'SET_ASSIGNEE', agentId: agentId === '' ? null : agentId })"
    />
    <UiSelect
      v-else-if="action.type === 'SET_TOPIC'"
      :model-value="action.topicId"
      :label="t('config.automations.editor.topic')"
      :options="withReferenced(topicOptions, action.topicId, held('topic'))"
      :error="errorOf('topic')"
      @update:model-value="(topicId) => (action = { type: 'SET_TOPIC', topicId })"
    />
    <UiSelect
      v-else-if="action.type === 'ADD_TICKET_TAG' || action.type === 'REMOVE_TICKET_TAG'"
      :model-value="action.tagId"
      :label="t('config.automations.editor.tag')"
      :options="withReferenced(tagOptions, action.tagId, heldTag)"
      :error="errorOf('tag', 'tagRepeated')"
      @update:model-value="setTag"
    />
    <UiSelect
      v-else-if="action.type === 'SET_STATUS'"
      :model-value="action.statusId"
      data-part="action-status"
      :label="t('config.automations.editor.status')"
      :placeholder="t('config.automations.editor.chooseStatus')"
      :options="withReferenced(statusOptions, action.statusId, held('status'))"
      :error="errorOf('status', 'statusRepeated')"
      @update:model-value="(statusId) => (action = { type: 'SET_STATUS', statusId })"
    />
    <UiSelect
      v-else-if="action.type === 'SET_STATUS_CATEGORY'"
      :model-value="action.category"
      :label="t('config.automations.editor.statusCategory')"
      :options="categoryOptions"
      :error="errorOf('statusRepeated')"
      @update:model-value="(category) => (action = { type: 'SET_STATUS_CATEGORY', category: category as 'OPEN' })"
    />
    <template v-else-if="action.type === 'ADD_INTERNAL_NOTE'">
      <UiSelect
        v-model="noteSource"
        :label="t('config.automations.editor.noteSource')"
        :options="[
          { value: 'TEXT', label: t('config.automations.editor.noteSourceText') },
          { value: 'QUICK_REPLY', label: t('config.automations.editor.noteSourceQuickReply') },
        ]"
      />
      <AutomationRuleText
        v-if="action.note.source === 'TEXT'"
        :model-value="action.note.text"
        :label="t('config.automations.editor.noteText')"
        :hint="t('config.automations.text.noteHint')"
        :error="errorOf('noteText')"
        :fields="noteFields"
        @update:model-value="(text) => (action = { type: 'ADD_INTERNAL_NOTE', note: { source: 'TEXT', text } })"
      />
      <UiSelect
        v-else
        :model-value="action.note.quickReplyId"
        :label="t('config.automations.editor.quickReply')"
        :options="quickReplyOptions"
        :error="errorOf('quickReply')"
        @update:model-value="(quickReplyId) => (action = { type: 'ADD_INTERNAL_NOTE', note: { source: 'QUICK_REPLY', quickReplyId } })"
      />
      <p
        v-if="quickRepliesLoadFailed"
        class="action__quick-reply-warn"
        role="status"
      >
        {{ t('config.automations.editor.quickReplyLoadFailed') }}
      </p>
    </template>
    <template v-else-if="action.type === 'NOTIFY_AGENTS'">
      <UiSelect
        v-model="notifyRecipients"
        :label="t('config.automations.editor.notifyRecipients')"
        :options="[
          { value: 'ASSIGNEE', label: t('config.automations.editor.notifyAssignee') },
          { value: 'OWNER_TEAM', label: t('config.automations.editor.notifyOwnerTeam') },
          { value: 'TEAM', label: t('config.automations.editor.notifyTeam') },
          { value: 'AGENTS', label: t('config.automations.editor.notifyAgents') },
        ]"
      />
      <UiSelect
        v-if="action.recipients.kind === 'TEAM'"
        :model-value="action.recipients.teamId"
        :label="t('config.automations.editor.team')"
        :options="teamOptions"
        :error="errorOf('notifyTeam')"
        @update:model-value="setNotifyTeam"
      />
      <div
        v-else-if="action.recipients.kind === 'AGENTS'"
        class="action__agents"
        role="group"
        :aria-label="t('config.automations.editor.notifyAgentsPick')"
        :aria-describedby="errorOf('notifyAgents') ? agentsErrorId : undefined"
        :data-invalid="errorOf('notifyAgents') ? '' : undefined"
      >
        <UiCheckbox
          v-for="agent in notifyAgentChoices"
          :key="agent.id"
          :label="agent.label"
          :model-value="action.recipients.agentIds.includes(agent.id)"
          @update:model-value="(on) => toggleNotifyAgent(agent.id, on)"
        />
        <p
          v-if="errorOf('notifyAgents')"
          :id="agentsErrorId"
          class="action__error"
          data-part="error"
        >
          {{ errorOf('notifyAgents') }}
        </p>
      </div>
      <UiInput
        :model-value="action.text"
        :label="t('config.automations.editor.agentNoticeText')"
        :hint="t('config.automations.text.agentNoticeHint')"
        :error="errorOf('agentNoticeText')"
        multiline
        @update:model-value="setNotifyText"
      />
    </template>
    <AutomationRuleText
      v-else-if="action.type === 'SEND_CUSTOMER_NOTICE'"
      :model-value="action.template"
      :label="t('config.automations.editor.noticeTemplate')"
      :hint="t('config.automations.text.noticeHint')"
      :error="errorOf('noticeWithEscalatedToTeam', 'noticeWithInternalRequestOpened', 'noticeWithOriginTicketEnded', 'noticeText')"
      :fields="noticeFields"
      preview
      @update:model-value="(template) => (action = { type: 'SEND_CUSTOMER_NOTICE', template })"
    />
  </fieldset>
</template>

<style scoped>
.action {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
  min-inline-size: 0;
  margin: 0;
  padding: 0;
  border: 0;
}
.action__legend {
  padding: 0;
  margin-block-end: var(--space-3);
}
.action__title {
  margin: 0;
  font-size: var(--text-lg);
}
.action__customer {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  margin-block-start: var(--space-1);
  font-size: var(--text-sm);
  font-weight: 600;
}
.action__order {
  display: flex;
  flex-wrap: wrap;
  margin-inline-start: calc(-1 * var(--space-4)); /* the words of a quiet button line up with the rest of the detail */
}
.action__agents {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}
.action__error {
  margin: 0;
  font-size: var(--text-sm);
  font-weight: 600;
}
.action__quick-reply-warn {
  margin: 0;
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}
</style>
