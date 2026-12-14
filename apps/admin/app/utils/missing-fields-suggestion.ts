import { AUTOMATION_MISSING_FIELDS_PLACEHOLDER } from '@tasuke/sdk';
import type { AutomationAction, AutomationCondition, AutomationRule, CustomField, CustomFieldCatalog, ReplySettings, Topic } from '@tasuke/sdk';
import { rulesFor } from './form-rules';
import { ruleToDraft } from './automation-rule-draft';
import type { RuleDraft } from './automation-rule-draft';

/**
 * ADR-0145 §4: what the panel says about asking by e-mail for the form fields a ticket misses, and the rule it suggests. Worked out from the rules and the form it already
 * reads, for a page that only informs: which fields a ticket misses and whether a notice leaves are the API's to decide. Nothing here writes: the editor opens with a draft.
 */

/** Whether the customer of an e-mail is asked for a field, and why not: the product gives its options (`HOST`), or a likely value (`SUGGESTED`). */
export type EmailAsk = 'ASKED' | 'HOST' | 'SUGGESTED';

export function emailAskOf(field: Pick<CustomField, 'fill' | 'source'>): EmailAsk {
  if (field.source === 'HOST') return 'HOST';
  return field.fill === 'MANUAL' ? 'ASKED' : 'SUGGESTED';
}

export type SuggestionKind = 'CREATE' | 'OFF' | 'TOPIC' | 'TEXT';
/**
 * `CREATE`: no rule asks. `OFF`: one names the missing fields, but it is off. `TOPIC`: one that is on names them, but does not reach the topic. `TEXT`: one already writes
 * to the customer when the topic changes to this one, without the list.
 */
export type MissingFieldsSuggestion = { readonly kind: 'CREATE' } | { readonly kind: Exclude<SuggestionKind, 'CREATE'>; readonly rule: AutomationRule };

const LIST_FIELD = new RegExp(`\\{\\{\\s*${AUTOMATION_MISSING_FIELDS_PLACEHOLDER.replace('.', '\\.')}\\s*\\}\\}`);
const LIST = `{{${AUTOMATION_MISSING_FIELDS_PLACEHOLDER}}}`;
const isNotice = (action: AutomationAction): action is Extract<AutomationAction, { type: 'SEND_CUSTOMER_NOTICE' }> => action.type === 'SEND_CUSTOMER_NOTICE';
const namesTheList = (rule: AutomationRule): boolean => rule.actions.some((action) => isNotice(action) && LIST_FIELD.test(action.template));

/** A ticket that enters by e-mail has no topic yet, so a rule that runs when it is created asks for the fields of no topic. */
const CREATION_EVENTS: ReadonlySet<string> = new Set(['TICKET_CREATED', 'TICKET_CREATED_BY_MOVE', 'TICKET_CREATED_BY_SPLIT_TO_PRODUCT']);
const runsOnCreation = (rule: AutomationRule): boolean => rule.trigger.type === 'EVENT' && CREATION_EVENTS.has(rule.trigger.event);

/** Whether a condition can hold for an e-mail ticket of the topic that misses fields. One about anything else (a priority, a company) depends on the ticket, so it can. */
function canHold(condition: AutomationCondition, topicId: string): boolean {
  const is = condition.operator === 'IS';
  switch (condition.field) {
    case 'TOPIC':
      return (condition.value === topicId) === is;
    case 'CHANNEL':
      return (condition.value === 'EMAIL') === is;
    case 'CUSTOMER_REQUIRED_FIELDS':
      return (condition.value === 'MISSING') === is;
    default:
      return true;
  }
}

const anyCanHold = (any: readonly AutomationCondition[], topicId: string): boolean => any.length === 0 || any.some((condition) => canHold(condition, topicId));
const reaches = (rule: AutomationRule, topicId: string): boolean => !runsOnCreation(rule) && rule.conditions.all.every((condition) => canHold(condition, topicId)) && anyCanHold(rule.conditions.any, topicId);

/** What to suggest so the required fields of a topic are asked for by e-mail, in the order of the rules; `undefined` when one that is on already asks for them. */
export function missingFieldsSuggestion(rules: readonly AutomationRule[], topicId: string): MissingFieldsSuggestion | undefined {
  const naming = rules.filter(namesTheList);
  const on = naming.filter((rule) => rule.enabled);
  if (on.some((rule) => reaches(rule, topicId))) return undefined;
  if (on[0] !== undefined) return { kind: 'TOPIC', rule: on[0] };
  if (naming[0] !== undefined) return { kind: 'OFF', rule: naming[0] };
  const writing = rules.find((rule) => rule.enabled && rule.trigger.type === 'EVENT' && rule.trigger.event === 'TOPIC_CHANGED' && rule.actions.some(isNotice) && reaches(rule, topicId));
  return writing === undefined ? { kind: 'CREATE' } : { kind: 'TEXT', rule: writing };
}

/** The topics in use that require a field the customer can answer and no rule asks for it, each with what to suggest. */
export function topicsWithUnaskedFields(catalog: CustomFieldCatalog, topics: readonly Topic[], rules: readonly AutomationRule[]): Map<string, MissingFieldsSuggestion> {
  const asked = new Set(catalog.fields.filter((field) => emailAskOf(field) === 'ASKED').map((field) => field.id));
  return new Map(
    topics.flatMap((topic): [string, MissingFieldsSuggestion][] => {
      if (topic.archived || ![...rulesFor(catalog, topics, topic.id).values()].some((rule) => rule.rule === 'REQUIRED' && asked.has(rule.fieldId))) return [];
      const suggestion = missingFieldsSuggestion(rules, topic.id);
      return suggestion === undefined ? [] : [[topic.id, suggestion]];
    }),
  );
}

type CustomerLanguage = ReplySettings['customerLanguage'];

/** The suggested rule's words, in the language of the product's customer (not the panel's): the admin reads and changes them before saving. */
const SUGGESTED: Readonly<Record<CustomerLanguage, { readonly name: string; readonly template: string }>> = {
  es: {
    name: 'Pedir los datos que faltan',
    template: `Hola {{contact.firstName}}: para avanzar con tu consulta {{ticket.number}} necesitamos estos datos:\n\n${LIST}\n\nResponde a este correo con la información y los archivos.`,
  },
  en: {
    name: 'Ask for the missing information',
    template: `Hi {{contact.firstName}}, to move forward with your request {{ticket.number}} we need this information:\n\n${LIST}\n\nPlease reply to this email with the information and the files.`,
  },
};

const MISSING: AutomationCondition = { field: 'CUSTOMER_REQUIRED_FIELDS', operator: 'IS', value: 'MISSING' };

function newDraft(language: CustomerLanguage): RuleDraft {
  const { name, template } = SUGGESTED[language];
  return {
    name,
    stopProcessing: false,
    enabled: false,
    trigger: { kind: 'EVENT', event: 'TOPIC_CHANGED' },
    conditions: { all: [{ field: 'CHANNEL', operator: 'IS', value: 'EMAIL' }, MISSING], any: [] },
    actions: [{ type: 'SEND_CUSTOMER_NOTICE', template }],
  };
}

/** The rule changed only in what keeps it from the topic: those conditions go, and the topic joins the ones of «alguna». */
function reachingDraft(rule: AutomationRule, topicId: string): RuleDraft {
  const draft = ruleToDraft(rule);
  const { all, any } = draft.conditions;
  return {
    ...draft,
    trigger: runsOnCreation(rule) ? { kind: 'EVENT', event: 'TOPIC_CHANGED' } : draft.trigger,
    conditions: { all: all.filter((condition) => canHold(condition, topicId)), any: anyCanHold(any, topicId) ? any : [...any, { field: 'TOPIC', operator: 'IS', value: topicId }] },
  };
}

/** The rule with the list at the end of its first notice, whose text stays as the admin wrote it, and only for tickets that miss fields. */
function listingDraft(rule: AutomationRule): RuleDraft {
  const draft = ruleToDraft(rule);
  const first = draft.actions.findIndex(isNotice);
  const { all, any } = draft.conditions;
  return {
    ...draft,
    conditions: { all: all.some((condition) => condition.field === 'CUSTOMER_REQUIRED_FIELDS') ? all : [...all, MISSING], any },
    actions: draft.actions.map((action, index) => (index === first && isNotice(action) ? { ...action, template: `${action.template}\n\n${LIST}` } : action)),
  };
}

/** What the rule editor opens with: a draft nobody saved, and the rule it changes when it is not a new one. */
export interface SuggestedRule {
  readonly kind: SuggestionKind;
  readonly draft: RuleDraft;
  readonly ruleId?: string;
}

const SUGGEST = 'suggest';
const TOPIC = 'topic';
const MISSING_FIELDS = 'missing-fields';

/** The address of «Automatizaciones» that opens the suggestion for a topic. It names the topic only: the rule is worked out again from the ones read there. */
export const suggestionQuery = (topicId: string): Record<string, string> => ({ [SUGGEST]: MISSING_FIELDS, [TOPIC]: topicId });

/** The topic an address asks a suggestion for. */
export function suggestedTopic(query: Readonly<Record<string, unknown>>): string | undefined {
  const topicId = query[TOPIC];
  return query[SUGGEST] === MISSING_FIELDS && typeof topicId === 'string' && topicId !== '' ? topicId : undefined;
}

/** The same address without the suggestion: every other parameter stays as it is. */
export const withoutSuggestion = <T>(query: Readonly<Record<string, T>>): Record<string, T> => Object.fromEntries(Object.entries(query).filter(([key]) => key !== SUGGEST && key !== TOPIC));

/** What the editor opens with for an address; `undefined` when it asks for nothing or a rule already asks for the fields of its topic. */
export function openingOf(query: Readonly<Record<string, unknown>>, rules: readonly AutomationRule[], language: CustomerLanguage): SuggestedRule | undefined {
  const topicId = suggestedTopic(query);
  const suggestion = topicId === undefined ? undefined : missingFieldsSuggestion(rules, topicId);
  if (topicId === undefined || suggestion === undefined) return undefined;
  if (suggestion.kind === 'CREATE') return { kind: 'CREATE', draft: newDraft(language) };
  return { kind: suggestion.kind, ruleId: suggestion.rule.id, draft: suggestion.kind === 'TEXT' ? listingDraft(suggestion.rule) : reachingDraft(suggestion.rule, topicId) };
}
