import type { AutomationCondition } from '@tasuke/sdk';
import type { Lookup } from './directory';

export const CONDITION_FIELDS = [
  'CHANNEL',
  'ORIGIN',
  'TOPIC',
  'PRIORITY',
  'ASSIGNEE',
  'OWNER_TEAM',
  'ESCALATION_TEAM', // ADR-0149 §2: only with the trigger «Se deriva a un equipo»
  'INTERNAL_REQUEST_PRODUCT', // ADR-0151 §2: only with the trigger «Se abre una solicitud interna»
  'ORIGIN_TICKET_STATE', // ADR-0154 §4: only with the trigger «Termina el ticket de origen»
  'COMPANY',
  'SLA',
  'STATUS_CATEGORY',
  'STATUS',
  'TICKET_TAG',
  'COMPANY_TAG',
  'ALIAS',
  'CUSTOMER_REQUIRED_FIELDS', // ADR-0145 §1
] as const satisfies readonly AutomationCondition['field'][];

export type ConditionField = (typeof CONDITION_FIELDS)[number];

export function emptyCondition(field: ConditionField = 'PRIORITY'): AutomationCondition {
  switch (field) {
    case 'CHANNEL':
      return { field, operator: 'IS', value: 'WEB' };
    case 'ORIGIN':
      return { field, operator: 'IS', value: 'NEW' };
    case 'TOPIC':
      return { field, operator: 'IS', value: null };
    case 'PRIORITY':
      return { field, operator: 'IS', value: 'NORMAL' };
    case 'ASSIGNEE':
      return { field, operator: 'IS', value: null };
    case 'OWNER_TEAM':
    case 'ESCALATION_TEAM':
    case 'INTERNAL_REQUEST_PRODUCT':
      return { field, operator: 'IS', value: '' };
    case 'COMPANY':
      return { field, operator: 'IS', value: null };
    case 'SLA':
      return { field, operator: 'IS', clock: 'FIRST_RESPONSE', value: 'ON_TIME' };
    case 'ORIGIN_TICKET_STATE':
      return { field, operator: 'IS', value: 'SOLVED' };
    case 'STATUS_CATEGORY':
      return { field, operator: 'IS', value: 'OPEN' };
    case 'STATUS':
      return { field, operator: 'IS', value: '' };
    case 'TICKET_TAG':
    case 'COMPANY_TAG':
    case 'ALIAS':
      return { field, operator: 'IS', value: '' };
    case 'CUSTOMER_REQUIRED_FIELDS':
      return { field, operator: 'IS', value: 'MISSING' };
  }
}

type CustomerFieldsCondition = Extract<AutomationCondition, { field: 'CUSTOMER_REQUIRED_FIELDS' }>;
/** ADR-0145 §1: the word a condition on the customer's required fields means. The editor shows no operator for it: «no es Faltan» says the same as «Completos». */
export const customerFieldsStanding = (condition: CustomerFieldsCondition): CustomerFieldsCondition['value'] => {
  if (condition.operator === 'IS') return condition.value;
  return condition.value === 'MISSING' ? 'COMPLETE' : 'MISSING';
};

/** The fields a condition may test. `ALIAS` (ADR-0116 §14) only when an alias points at the product, or when the condition already tests one (it stays readable); `ESCALATION_TEAM` (ADR-0149 §2) the same, for the trigger «Se deriva a un equipo», `INTERNAL_REQUEST_PRODUCT` (ADR-0151 §2) for «Se abre una solicitud interna», and `ORIGIN_TICKET_STATE` (ADR-0154 §4) for «Termina el ticket de origen». */
export function conditionFieldOptions(t: (key: string) => string, offerAlias = true, offerEscalationTeam = false, offerInternalRequestProduct = false, offerOriginState = false): { value: ConditionField; label: string }[] {
  return CONDITION_FIELDS.filter((field) => (field !== 'ALIAS' || offerAlias) && (field !== 'ESCALATION_TEAM' || offerEscalationTeam) && (field !== 'INTERNAL_REQUEST_PRODUCT' || offerInternalRequestProduct) && (field !== 'ORIGIN_TICKET_STATE' || offerOriginState)).map((field) => ({ value: field, label: t(`config.automations.conditions.field.${field}`) }));
}

/**
 * The choice of a select whose empty value already means «none» (`null`), while what it asks for is still to be chosen (empty, as a template leaves it): an option that says so is selected, and goes away
 * with the choice.
 */
const TO_CHOOSE = 'to-choose';
export const choiceOrNone = (held: string | null): string => (held === null ? '' : held || TO_CHOOSE);
export const withToChoose = (options: readonly ChoiceOption[], held: string | null, label: string): (ChoiceOption & { disabled?: boolean })[] =>
  held === '' ? [{ value: TO_CHOOSE, label, disabled: true }, ...options] : [...options];

export function statusesInCategory(lookup: Lookup, category: string): { value: string; label: string }[] {
  return lookup
    .statuses()
    .filter((status) => status.category === category && !status.archived)
    .map((status) => ({ value: status.id, label: status.name }))
    .sort((a, b) => a.label.localeCompare(b.label));
}

export interface ChoiceOption {
  readonly value: string;
  readonly label: string;
}

type Translate = (key: string, params?: Record<string, unknown>) => string;

/**
 * How the editor names a status, topic, agent or tag a rule still references (ADR-0085): one archived or deactivated since keeps its
 * name with a mark, an id the directory no longer has reads as unavailable. Live items keep their plain name.
 */
export function referenceLabel(lookup: Lookup, kind: 'status' | 'topic' | 'agent' | 'tag', id: string, t: Translate): string {
  if (kind === 'tag') {
    // ADR-0091 §5: a tag archived since keeps its name, marked; the rule's run history says when it could not apply.
    const tag = lookup.tag(id);
    if (tag === undefined) return t('config.automations.editor.referenceMissing');
    return tag.archived ? t('tags.archivedName', { name: tag.name }) : tag.name;
  }
  if (kind === 'agent') {
    const agent = lookup.agent(id);
    if (agent === undefined) return t('config.automations.editor.referenceMissing');
    return agent.active ? agent.displayName : t('config.automations.editor.referenceInactive', { name: agent.displayName });
  }
  const item = kind === 'status' ? lookup.status(id) : lookup.topics().find((topic) => topic.id === id);
  if (item === undefined) return t('config.automations.editor.referenceMissing');
  const name = kind === 'topic' ? (lookup.topicPath(id) ?? [item.name]).join(' › ') : item.name;
  return item.archived ? t('config.automations.editor.referenceArchived', { name }) : name;
}

/**
 * The options of a select plus the value it holds when that value is not among them (a status or topic archived, an agent
 * deactivated after the rule was saved), so the select never shows blank. Only the held value is added: nothing archived or
 * inactive is offered for a new choice.
 */
export function withReferenced(options: readonly ChoiceOption[], held: string | null | undefined, label: (id: string) => string): ChoiceOption[] {
  if (held == null || held === '' || options.some((option) => option.value === held)) return [...options];
  return [...options, { value: held, label: label(held) }];
}
