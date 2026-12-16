import type { AutomationAction, AutomationCondition, AutomationRule, CustomField, ProductAlias } from '@tasuke/sdk';
import { customerFieldsStanding, referenceLabel } from './automation-rule-condition-fields';
import type { CustomFieldCondition } from './automation-rule-custom-fields';
import { describeAutomationTrigger } from './automation-rules';
import type { Lookup } from './directory';
import { aliasName } from './report-entry-filters';

/** The names behind the ids of a rule. `aliases` and `customFields` are `undefined` until they are read (or when they cannot be): a condition on one is then said without naming it. */
export interface RuleNames {
  readonly lookup: Lookup;
  readonly aliases: readonly ProductAlias[] | undefined;
  readonly customFields: readonly CustomField[] | undefined;
  /** ADR-0151: the products an internal request may go to; `undefined` until they are read (or when they cannot be), or when no rule needs them. */
  readonly products?: readonly { readonly id: string; readonly name: string }[];
}
export interface RuleWords {
  readonly t: (key: string, params?: Record<string, unknown>) => string;
  readonly locale: string;
}
type SaidRule = Pick<AutomationRule, 'trigger' | 'conditions' | 'actions'>;

const SENTENCE = 'config.automations.sentence';

/** What a status, topic, agent or tag is called, marked when it is archived or inactive, or what stands for one that is gone. */
export function referenceName(kind: 'status' | 'topic' | 'agent' | 'tag', id: string, lookup: Lookup, t: RuleWords['t']): string {
  const known = { status: lookup.status, topic: lookup.topicName, agent: lookup.agent, tag: lookup.tag }[kind](id) !== undefined;
  return known ? referenceLabel(lookup, kind, id, t) : t(`${SENTENCE}.gone`);
}

/**
 * A condition as it is said: either on its own (`text`), or as a wording that takes its value (`say`), so the alternatives on the same thing (`about`) can share one:
 * «la prioridad es Alta o Urgente».
 */
type Clause = { readonly text: string } | { readonly about: string; readonly value: string; readonly say: (value: string) => string };

/** What a rule says, piece by piece: what triggers it, each condition that must hold, each alternative, the conditions as one text (`undefined` when it reaches every ticket) and each thing it does. */
interface RuleParts {
  readonly when: string;
  readonly all: string[];
  readonly any: string[];
  readonly conditions: string | undefined;
  readonly actions: string[];
}
function ruleParts(rule: SaidRule, { lookup, aliases, customFields, products }: RuleNames, { t, locale }: RuleWords): RuleParts {
  const list = (type: 'conjunction' | 'disjunction', items: readonly string[]): string => new Intl.ListFormat(locale, { type }).format(new Set(items));
  /** A name, what stands for one that is gone, or the gap of one still to be chosen. */
  const named = (id: string, name: string | undefined): string => (id === '' ? t(`${SENTENCE}.gap`) : (name ?? t(`${SENTENCE}.gone`)));
  const reference = (kind: 'status' | 'topic' | 'agent' | 'tag', id: string): string => named(id, referenceName(kind, id, lookup, t));
  const inSentence = (label: string): string => label.toLocaleLowerCase(locale);

  const customFieldClause = (condition: CustomFieldCondition): Clause => {
    const field = customFields?.find((candidate) => candidate.id === condition.fieldId);
    if (field === undefined) return { text: t(`${SENTENCE}.unread.customField`) };
    const { operator, value } = condition;
    const name = field.archived ? t('config.automations.editor.referenceArchived', { name: field.label }) : field.label;
    if (typeof value === 'boolean') return { text: t(`${SENTENCE}.customField.${value === (operator === 'IS') ? 'checked' : 'unchecked'}`, { field: name }) };
    const said = Number.isNaN(value) ? '' : String(value);
    return {
      about: `${condition.fieldId} ${operator}`,
      value: named(said, field.options.find((option) => option.value === value)?.label ?? said),
      say: (values) => t(`${SENTENCE}.customField.${operator}`, { field: name, value: values }),
    };
  };

  const clause = (condition: AutomationCondition): Clause => {
    const { field, operator } = condition;
    const taking = (value: string, params: Record<string, string> = {}): Clause => ({
      about: [field, operator, ...Object.values(params)].join(' '),
      value,
      say: (values) => t(`${SENTENCE}.condition.${field}.${operator}`, { ...params, value: values }),
    });
    const optional = (value: string | null, name: (id: string) => string): Clause => (value === null ? { text: t(`${SENTENCE}.none.${field}.${operator}`) } : taking(name(value)));
    switch (condition.field) {
      case 'CHANNEL':
        return taking(t(`tickets.activity.source.${condition.value}`));
      case 'ORIGIN':
        return taking(t(`config.automations.conditions.origin.${condition.value}`));
      case 'PRIORITY':
        return taking(t(`tickets.priority.${condition.value}`));
      case 'STATUS_CATEGORY':
        return taking(t(`config.automations.statusCategory.${condition.value}`));
      case 'SLA':
        return taking(inSentence(t(`config.automations.conditions.sla.${condition.value}`)), {
          clock: inSentence(t(`tickets.sla.clock.${condition.clock === 'FIRST_RESPONSE' ? 'firstResponse' : 'resolution'}`)),
        });
      case 'TOPIC':
        return optional(condition.value, (id) => reference('topic', id));
      case 'ASSIGNEE':
        return optional(condition.value, (id) => reference('agent', id));
      case 'COMPANY':
        return optional(condition.value, (id) => named(id, lookup.companyName(id)));
      case 'OWNER_TEAM':
      case 'ESCALATION_TEAM':
        return taking(named(condition.value, lookup.teamName(condition.value)));
      case 'INTERNAL_REQUEST_PRODUCT': {
        if (products === undefined) return { text: t(`${SENTENCE}.unread.product`) };
        return taking(named(condition.value, products.find((product) => product.id === condition.value)?.name));
      }
      case 'ORIGIN_TICKET_STATE':
        return taking(inSentence(t(`config.automations.conditions.originState.${condition.value}`)));
      case 'STATUS':
        return taking(reference('status', condition.value));
      case 'TICKET_TAG':
      case 'COMPANY_TAG':
        return taking(reference('tag', condition.value));
      case 'ALIAS': {
        if (aliases === undefined) return { text: t(`${SENTENCE}.unread.alias`) };
        const alias = aliases.find((candidate) => candidate.id === condition.value);
        return taking(named(condition.value, alias === undefined ? undefined : aliasName(alias, t)));
      }
      case 'CUSTOMER_REQUIRED_FIELDS':
        return { text: t(`${SENTENCE}.customerFields.${customerFieldsStanding(condition)}`) };
      case 'CUSTOM_FIELD':
        return customFieldClause(condition);
      default:
        return { text: t(`${SENTENCE}.condition.other`) }; // the API may know one this panel does not yet
    }
  };
  const said = (one: Clause): string => ('text' in one ? one.text : one.say(one.value));

  /** The alternatives, with the values on the same thing joined. «Is not A or is not B» is not «is neither A nor B», so what is denied is never joined. */
  const alternatives = (conditions: readonly AutomationCondition[]): string[] => {
    const joined: { about?: string; values: string[]; say: (value: string) => string }[] = [];
    for (const condition of conditions) {
      const one = clause(condition);
      const joins = 'about' in one && (condition.operator === 'IS' || condition.operator === 'CONTAINS');
      const same = joins ? joined.find((candidate) => candidate.about === one.about) : undefined;
      if (same !== undefined && 'value' in one) same.values.push(one.value);
      else if ('text' in one) joined.push({ values: [], say: () => one.text });
      else joined.push({ about: joins ? one.about : undefined, values: [one.value], say: one.say });
    }
    return joined.map(({ values, say }) => say(list('disjunction', values)));
  };

  const all = rule.conditions.all.map((condition) => said(clause(condition)));
  const conditions = (): string | undefined => {
    const any = alternatives(rule.conditions.any);
    // One alternative has to hold, like every other condition.
    if (any.length <= 1) return all.length + any.length === 0 ? undefined : list('conjunction', [...all, ...any]);
    const either = list('disjunction', any);
    return all.length === 0 ? either : t(`${SENTENCE}.besides`, { all: list('conjunction', all), any: either });
  };

  const action = (one: AutomationAction): string => {
    const taking = (value: string): string => t(`${SENTENCE}.action.${one.type}`, { value });
    switch (one.type) {
      case 'SET_PRIORITY':
        return taking(t(`tickets.priority.${one.priority}`));
      case 'SET_ASSIGNEE':
        return one.agentId === null ? t(`${SENTENCE}.action.unassign`) : taking(reference('agent', one.agentId));
      case 'SET_TOPIC':
        return taking(reference('topic', one.topicId));
      case 'ADD_TICKET_TAG':
      case 'REMOVE_TICKET_TAG':
        return taking(reference('tag', one.tagId));
      case 'SET_STATUS':
        return taking(reference('status', one.statusId));
      case 'SET_STATUS_CATEGORY':
        return taking(t(`config.automations.statusCategory.${one.category}`));
      case 'ADD_INTERNAL_NOTE':
      case 'SEND_CUSTOMER_NOTICE':
        return t(`${SENTENCE}.action.${one.type}`);
      case 'NOTIFY_AGENTS': {
        const { recipients } = one;
        const agents = (ids: readonly string[]): string => (ids.length === 0 ? named('', undefined) : list('conjunction', ids.map((id) => reference('agent', id))));
        const value = recipients.kind === 'TEAM' ? named(recipients.teamId, lookup.teamName(recipients.teamId)) : recipients.kind === 'AGENTS' ? agents(recipients.agentIds) : '';
        return t(`${SENTENCE}.action.notify.${recipients.kind}`, { value });
      }
      default:
        return t(`${SENTENCE}.action.other`); // the API may know one this panel does not yet
    }
  };

  return {
    when: describeAutomationTrigger(rule.trigger, t, (id) => reference('status', id)),
    all,
    any: rule.conditions.any.map((condition) => said(clause(condition))),
    conditions: conditions(),
    actions: rule.actions.map(action),
  };
}

function sayIn(wording: string, { when, conditions, actions }: RuleParts, { t, locale }: RuleWords): string {
  const does = actions.length === 0 ? t(`${SENTENCE}.nothing`) : new Intl.ListFormat(locale, { type: 'conjunction' }).format(new Set(actions));
  return t(`${SENTENCE}.${wording}${conditions === undefined ? '' : 'If'}`, { when, conditions, actions: does }).replace(/…\.$/, '…'); // what ends in a gap takes no full stop
}

/** A rule in one sentence: «Cuando se crea un ticket, si el tema es Facturación, entonces cambia la prioridad a Urgente.» It never holds the text of a note or a notice. */
export function sayAutomationRule(rule: SaidRule, names: RuleNames, words: RuleWords): string {
  return sayIn('whole', ruleParts(rule, names, words), words);
}

/** The same for a rule listed under its trigger: the event is left out, as the group says it; a time rule says its own time. */
export function sayAutomationRuleInGroup(rule: SaidRule, names: RuleNames, words: RuleWords): string {
  return sayIn(rule.trigger.type === 'TIME' ? 'groupTime' : 'group', ruleParts(rule, names, words), words);
}

/** The pieces of the sentence, each one as a line of its own: the steps of a rule in its editor, where the step itself says «Cuando». */
export function automationRuleSteps(rule: SaidRule, names: RuleNames, words: RuleWords): Pick<RuleParts, 'when' | 'all' | 'any' | 'actions'> {
  const line = (text: string): string => text.charAt(0).toLocaleUpperCase(words.locale) + text.slice(1);
  const { when: full, all, any, actions } = ruleParts(rule, names, words);
  const when = rule.trigger.type === 'EVENT' ? words.t(`config.automations.eventName.${rule.trigger.event}`) : full;
  return { when, all: all.map(line), any: any.map(line), actions: actions.map(line) };
}

/** Whether the customer gets something of what the rule does. */
export const customerSees = (actions: readonly AutomationAction[]): boolean => actions.some((action) => action.type === 'SEND_CUSTOMER_NOTICE');
