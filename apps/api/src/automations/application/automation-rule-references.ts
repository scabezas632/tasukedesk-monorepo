import { hasAtLeast } from '../../shared/kernel/actor-ref.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import {
  AutomationRuleAgentUnavailableError,
  AutomationRuleAliasUnavailableError,
  AutomationRuleCustomFieldUnavailableError,
  AutomationRuleQuickReplyUnavailableError,
  AutomationRuleStatusUnavailableError,
  AutomationRuleTagUnavailableError,
  AutomationRuleTeamUnavailableError,
  AutomationRuleTopicUnavailableError,
  InvalidAutomationRuleError,
} from '../domain/automation-rule.errors.js';
import type { AutomationRuleReferencePart } from '../domain/automation-rule.errors.js';
import { customFieldConditionFits } from '../domain/automation-rule.js';
import type { AutomationAction, AutomationCondition, AutomationRule } from '../domain/automation-rule.js';
import type { AutomationAgentDirectory } from './ports/automation-agent.directory.js';
import type { AutomationCustomField, AutomationProductDirectory } from './ports/automation-product.directory.js';
import type { AutomationQuickReplyDirectory } from './ports/automation-quick-reply.directory.js';

export type AutomationReferenceError =
  | AutomationRuleTopicUnavailableError
  | AutomationRuleStatusUnavailableError
  | AutomationRuleAgentUnavailableError
  | AutomationRuleTeamUnavailableError
  | AutomationRuleQuickReplyUnavailableError
  | AutomationRuleTagUnavailableError
  | AutomationRuleAliasUnavailableError
  | AutomationRuleCustomFieldUnavailableError
  | InvalidAutomationRuleError;

interface ReferenceDirectories {
  readonly products: AutomationProductDirectory;
  readonly agents: AutomationAgentDirectory;
  readonly quickReplies: AutomationQuickReplyDirectory;
}

/**
 * One id a rule names, where it names it, and what it must be in the rule's product. A condition may name what a ticket can still carry (an archived topic,
 * an archived status); an action sets only what a ticket can take now (an active topic, an active status).
 */
type Reference =
  | { readonly kind: 'TOPIC'; readonly id: string; readonly part: AutomationRuleReferencePart; readonly mustBeActive: boolean }
  | { readonly kind: 'STATUS'; readonly id: string; readonly part: AutomationRuleReferencePart; readonly category?: string; readonly mustBeActive: boolean }
  | { readonly kind: 'AGENT'; readonly id: string; readonly part: AutomationRuleReferencePart }
  | { readonly kind: 'TEAM'; readonly id: string; readonly part: AutomationRuleReferencePart }
  | { readonly kind: 'QUICK_REPLY'; readonly id: string; readonly part: AutomationRuleReferencePart }
  | { readonly kind: 'TAG'; readonly id: string; readonly part: AutomationRuleReferencePart; readonly mustBeActive: boolean }
  | { readonly kind: 'ALIAS'; readonly id: string; readonly part: AutomationRuleReferencePart }
  | { readonly kind: 'REQUEST_PRODUCT'; readonly id: string; readonly part: AutomationRuleReferencePart };

function conditionReferences(condition: AutomationCondition): Reference[] {
  if (condition.value === null || condition.field === 'CUSTOM_FIELD') return []; // "none": nothing to look up; a custom field is checked apart, with its catalog
  switch (condition.field) {
    case 'TOPIC':
      return [{ kind: 'TOPIC', id: condition.value, part: 'conditions', mustBeActive: false }];
    case 'STATUS':
      return [{ kind: 'STATUS', id: condition.value, part: 'conditions', mustBeActive: false }];
    case 'ASSIGNEE':
      return [{ kind: 'AGENT', id: condition.value, part: 'conditions' }];
    case 'OWNER_TEAM':
    case 'ESCALATION_TEAM': // ADR-0149 §2
      return [{ kind: 'TEAM', id: condition.value, part: 'conditions' }];
    case 'INTERNAL_REQUEST_PRODUCT': // ADR-0151 §2
      return [{ kind: 'REQUEST_PRODUCT', id: condition.value, part: 'conditions' }];
    case 'TICKET_TAG':
    case 'COMPANY_TAG':
      return [{ kind: 'TAG', id: condition.value, part: 'conditions', mustBeActive: false }];
    case 'ALIAS':
      return [{ kind: 'ALIAS', id: condition.value, part: 'conditions' }];
    default:
      // A company is the organization's, not the product's (ADR-0041): a rule on one the organization no longer has simply matches no ticket.
      return [];
  }
}

function actionReferences(action: AutomationAction): Reference[] {
  switch (action.type) {
    case 'SET_ASSIGNEE':
      return action.agentId === null ? [] : [{ kind: 'AGENT', id: action.agentId, part: 'actions' }];
    case 'SET_TOPIC':
      return [{ kind: 'TOPIC', id: action.topicId, part: 'actions', mustBeActive: true }];
    case 'SET_STATUS':
      return [{ kind: 'STATUS', id: action.statusId, part: 'actions', mustBeActive: true }]; // ADR-0144 §4
    case 'ADD_TICKET_TAG':
    case 'REMOVE_TICKET_TAG':
      // ADR-0091 §5: «solo etiquetas activas del producto de la regla», to add and to remove alike.
      return [{ kind: 'TAG', id: action.tagId, part: 'actions', mustBeActive: true }];
    case 'ADD_INTERNAL_NOTE':
      return action.note.source === 'QUICK_REPLY' ? [{ kind: 'QUICK_REPLY', id: action.note.quickReplyId, part: 'actions' }] : [];
    case 'NOTIFY_AGENTS': {
      const { recipients } = action;
      if (recipients.kind === 'TEAM') return [{ kind: 'TEAM', id: recipients.teamId, part: 'actions' }];
      return recipients.kind === 'AGENTS' ? recipients.agentIds.map((id): Reference => ({ kind: 'AGENT', id, part: 'actions' })) : [];
    }
    default:
      return [];
  }
}

function referencesOf(rule: AutomationRule): Reference[] {
  const { trigger, conditions, actions } = rule;
  const fromTrigger: Reference[] = trigger.type === 'TIME' && trigger.status?.statusId != null ? [{ kind: 'STATUS', id: trigger.status.statusId, part: 'trigger', category: trigger.status.category, mustBeActive: false }] : [];
  return [...fromTrigger, ...conditions.all.flatMap(conditionReferences), ...conditions.any.flatMap(conditionReferences), ...actions.flatMap(actionReferences)];
}

async function check(directories: ReferenceDirectories, productId: string, reference: Reference): Promise<Result<void, AutomationReferenceError>> {
  switch (reference.kind) {
    case 'TOPIC': {
      const topic = await directories.products.topicOf(productId, reference.id);
      const usable = topic.isSome() && (!reference.mustBeActive || topic.unwrap().active);
      return usable ? Ok(undefined) : Err(new AutomationRuleTopicUnavailableError(reference.part));
    }
    case 'STATUS': {
      const status = await directories.products.statusOf(productId, reference.id);
      const usable = status.isSome() && (reference.category === undefined || status.unwrap().category === reference.category) && (!reference.mustBeActive || status.unwrap().active);
      return usable ? Ok(undefined) : Err(new AutomationRuleStatusUnavailableError(reference.part));
    }
    case 'AGENT':
      // ADR-0121 §4: an agent a rule names works tickets (at least AGENT); a VIEWER is never assigned, looked for as the assignee or notified by a rule
      return (await directories.agents.roleIn(reference.id, productId)).map((role) => hasAtLeast(role, 'AGENT')).unwrapOr(false) ? Ok(undefined) : Err(new AutomationRuleAgentUnavailableError(reference.part));
    case 'TEAM':
      return (await directories.products.isTeamOf(productId, reference.id)) ? Ok(undefined) : Err(new AutomationRuleTeamUnavailableError(reference.part));
    case 'TAG': {
      const tag = await directories.products.tagOf(productId, reference.id);
      const usable = tag.isSome() && (!reference.mustBeActive || tag.unwrap().active);
      return usable ? Ok(undefined) : Err(new AutomationRuleTagUnavailableError(reference.part));
    }
    case 'ALIAS':
      return (await directories.products.isAliasOf(productId, reference.id)) ? Ok(undefined) : Err(new AutomationRuleAliasUnavailableError(reference.part));
    case 'REQUEST_PRODUCT':
      // ADR-0151 §2: the organization's, not the rule's product's: a request goes to ANOTHER product (ADR-0110 §2), so the rule's own is never one.
      return reference.id !== productId && (await directories.products.productExists(reference.id)) ? Ok(undefined) : Err(new InvalidAutomationRuleError(reference.part, 'INVALID'));
    case 'QUICK_REPLY':
      return (await directories.quickReplies.isProductReplyOf(productId, reference.id)) ? Ok(undefined) : Err(new AutomationRuleQuickReplyUnavailableError(reference.part));
  }
}

/** ADR-0118 §8, §13: a field whose value may decide: every field but a CONTEXT one the page reports unsigned. */
export const decides = (field: AutomationCustomField): boolean => field.fill !== 'CONTEXT' || field.trust === 'TOKEN';

/**
 * ADR-0118 §13: every custom field a condition names is a field of the rule's product (archived too: a ticket may keep its value) that may decide and that a
 * condition compares (a SELECT, CHECKBOX, NUMBER or MULTI_SELECT); its operator and value fit its type, and a static option value is one of its options. The
 * catalog is read once, and only for a rule that names a custom field.
 */
async function checkCustomFieldConditions(products: AutomationProductDirectory, rule: AutomationRule): Promise<Result<void, AutomationReferenceError>> {
  if (rule.customFieldIds().length === 0) return Ok(undefined);
  const catalog = await products.customFieldsOf(rule.productId);
  const { all, any } = rule.conditions;
  for (const condition of [...all, ...any]) {
    if (condition.field !== 'CUSTOM_FIELD') continue;
    const field = catalog.find((candidate) => candidate.fieldId === condition.fieldId);
    if (field === undefined || !decides(field) || !['SELECT', 'CHECKBOX', 'NUMBER', 'MULTI_SELECT'].includes(field.type)) return Err(new AutomationRuleCustomFieldUnavailableError('conditions'));
    if (!customFieldConditionFits(field.type, condition.operator, condition.value)) return Err(new InvalidAutomationRuleError('conditions', 'INVALID'));
    if (field.optionValues !== null && !field.optionValues.includes(condition.value as string)) return Err(new InvalidAutomationRuleError('conditions', 'INVALID'));
  }
  return Ok(undefined);
}

/**
 * ADR-0118 §13 with golden rule 1: every `{{ticket.fields.<key>}}` of a rule's customer notice is a field of its product the customer sees (never a CONTEXT one),
 * and of the text of its notes any field but a CONTEXT one the page reports; archived fields too (a ticket may keep their value). Refused as a field outside
 * the allowed set, as any other placeholder of a notice is. A FILE field is never a placeholder (ADR-0143 §11). The catalog is read once, and only for a rule that names a custom field.
 */
async function checkCustomFieldPlaceholders(products: AutomationProductDirectory, rule: AutomationRule): Promise<Result<void, InvalidAutomationRuleError>> {
  const { notices, notes } = rule.customFieldPlaceholders();
  if (notices.length === 0 && notes.length === 0) return Ok(undefined);
  const catalog = await products.customFieldsOf(rule.productId);
  const byKey = (key: string): AutomationCustomField | undefined => catalog.find((field) => field.key === key);
  const customerSees = (key: string): boolean => {
    const field = byKey(key);
    return field !== undefined && field.type !== 'FILE' && field.fill !== 'CONTEXT' && field.visibleToCustomer;
  };
  const agentsMaySee = (key: string): boolean => {
    const field = byKey(key);
    return field !== undefined && field.type !== 'FILE' && decides(field);
  };
  return notices.every(customerSees) && notes.every(agentsMaySee) ? Ok(undefined) : Err(new InvalidAutomationRuleError('actions', 'UNKNOWN_FIELD'));
}

/**
 * ADR-0085 §2, §3: every id a rule names belongs to ITS product, checked in the order the panel shows the parts (trigger, conditions, actions); the first that
 * does not is the answer (422 with a code per kind of reference). Golden rule 9: a rule never reaches what its product does not have.
 */
export async function checkReferences(directories: ReferenceDirectories, rule: AutomationRule): Promise<Result<void, AutomationReferenceError>> {
  const references = referencesOf(rule);
  for (const part of ['trigger', 'conditions', 'actions'] as const) {
    for (const reference of references.filter((candidate) => candidate.part === part)) {
      const checked = await check(directories, rule.productId, reference);
      if (checked.isErr()) return checked;
    }
    const customFields = part === 'conditions' ? await checkCustomFieldConditions(directories.products, rule) : part === 'actions' ? await checkCustomFieldPlaceholders(directories.products, rule) : Ok(undefined);
    if (customFields.isErr()) return customFields;
  }
  return Ok(undefined);
}

/**
 * ADR-0116 §14: the check above runs outside the unit of work that saves the rule, so a group alias it found may be removed before the rule is stored, and that
 * removal would not see the rule to pause it. Inside that unit of work, the aliases the rule names are checked again and held (the groups that keep them are
 * written), so the removal conflicts and retries instead. A rule that names no alias holds nothing.
 */
export async function holdAliases(products: AutomationProductDirectory, rule: AutomationRule): Promise<Result<void, AutomationRuleAliasUnavailableError | ConcurrencyError>> {
  const aliasIds = referencesOf(rule).flatMap((reference) => (reference.kind === 'ALIAS' ? [reference.id] : []));
  if (aliasIds.length === 0) return Ok(undefined);
  const held = await products.holdAliases(rule.productId, aliasIds);
  if (held.isErr()) return held;
  return held.unwrap() ? Ok(undefined) : Err(new AutomationRuleAliasUnavailableError('conditions'));
}
