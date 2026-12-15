import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { AutomationRule } from '../../domain/automation-rule.js';
import type { AutomationAction, AutomationCondition, AutomationNote, AutomationNoticeRecipients, AutomationRuleSnapshot, AutomationTrigger } from '../../domain/automation-rule.js';
import { PENDING_ACTIVATION } from './automation-rule.schema.js';
import type { AutomationRuleDoc, StoredPart } from './automation-rule.schema.js';

/**
 * The parts of a rule to and from their stored shape: the same objects, with every id a BSON UUID (ids are never stored as strings). Written by `toDocument`
 * from a rule the domain validated, so reading trusts the shape: a document that breaks it is a bug, not input.
 */
const idTo = (id: string | null): Binary | null => (id === null ? null : toBinary(id));
const idFrom = (value: unknown): string | null => (value === null ? null : fromBinary(value as Binary));
const idFromRequired = (value: unknown): string => fromBinary(value as Binary);

/** The fields of a condition whose value is an id (or `null`, "none"); the others hold a code. */
const ID_CONDITIONS: ReadonlySet<AutomationCondition['field']> = new Set(['TOPIC', 'ASSIGNEE', 'OWNER_TEAM', 'ESCALATION_TEAM', 'INTERNAL_REQUEST_PRODUCT', 'COMPANY', 'STATUS', 'TICKET_TAG', 'COMPANY_TAG', 'ALIAS']);

function triggerTo(trigger: AutomationTrigger): StoredPart {
  if (trigger.type === 'EVENT') return { ...trigger };
  return { type: 'TIME', after: { ...trigger.after }, status: trigger.status === null ? null : { category: trigger.status.category, statusId: idTo(trigger.status.statusId) } };
}

function triggerFrom(stored: StoredPart): AutomationTrigger {
  if (stored.type === 'EVENT') return { ...stored } as unknown as AutomationTrigger;
  const time = stored as unknown as Extract<AutomationTrigger, { type: 'TIME' }> & { status: { statusId: unknown } | null };
  const status = time.status === null ? null : { category: time.status.category, statusId: idFrom(time.status.statusId) };
  return { type: 'TIME', after: { amount: time.after.amount, unit: time.after.unit }, status };
}

function conditionTo(condition: AutomationCondition): StoredPart {
  if (condition.field === 'CUSTOM_FIELD') return { ...condition, fieldId: toBinary(condition.fieldId) }; // ADR-0118 §13: the field by id, its value as typed
  return ID_CONDITIONS.has(condition.field) ? { ...condition, value: idTo(condition.value) } : { ...condition };
}
function conditionFrom(stored: StoredPart): AutomationCondition {
  if (stored.field === 'CUSTOM_FIELD') return { ...stored, fieldId: idFromRequired(stored.fieldId) } as unknown as AutomationCondition;
  return (ID_CONDITIONS.has(stored.field as AutomationCondition['field']) ? { ...stored, value: idFrom(stored.value) } : { ...stored }) as unknown as AutomationCondition;
}

function recipientsTo(recipients: AutomationNoticeRecipients): StoredPart {
  if (recipients.kind === 'TEAM') return { kind: 'TEAM', teamId: toBinary(recipients.teamId) };
  if (recipients.kind === 'AGENTS') return { kind: 'AGENTS', agentIds: recipients.agentIds.map(toBinary) };
  return { kind: recipients.kind };
}

function recipientsFrom(stored: StoredPart): AutomationNoticeRecipients {
  if (stored.kind === 'TEAM') return { kind: 'TEAM', teamId: idFromRequired(stored.teamId) };
  if (stored.kind === 'AGENTS') return { kind: 'AGENTS', agentIds: (stored.agentIds as unknown[]).map(idFromRequired) };
  return stored.kind === 'OWNER_TEAM' ? { kind: 'OWNER_TEAM' } : { kind: 'ASSIGNEE' };
}

function actionTo(action: AutomationAction): StoredPart {
  switch (action.type) {
    case 'SET_ASSIGNEE':
      return { type: action.type, agentId: idTo(action.agentId) };
    case 'SET_TOPIC':
      return { type: action.type, topicId: toBinary(action.topicId) };
    case 'SET_STATUS':
      return { type: action.type, statusId: toBinary(action.statusId) };
    case 'ADD_TICKET_TAG':
    case 'REMOVE_TICKET_TAG':
      return { type: action.type, tagId: toBinary(action.tagId) };
    case 'ADD_INTERNAL_NOTE':
      return { type: action.type, note: action.note.source === 'TEXT' ? { ...action.note } : { source: 'QUICK_REPLY', quickReplyId: toBinary(action.note.quickReplyId) } };
    case 'NOTIFY_AGENTS':
      return { type: action.type, recipients: recipientsTo(action.recipients), text: action.text };
    case 'SET_PRIORITY':
    case 'SET_STATUS_CATEGORY':
    case 'SEND_CUSTOMER_NOTICE':
      return { ...action };
  }
}

function actionFrom(stored: StoredPart): AutomationAction {
  switch (stored.type as AutomationAction['type']) {
    case 'SET_ASSIGNEE':
      return { type: 'SET_ASSIGNEE', agentId: idFrom(stored.agentId) };
    case 'SET_TOPIC':
      return { type: 'SET_TOPIC', topicId: idFromRequired(stored.topicId) };
    case 'SET_STATUS':
      return { type: 'SET_STATUS', statusId: idFromRequired(stored.statusId) };
    case 'ADD_TICKET_TAG':
    case 'REMOVE_TICKET_TAG':
      return { type: stored.type as 'ADD_TICKET_TAG' | 'REMOVE_TICKET_TAG', tagId: idFromRequired(stored.tagId) };
    case 'ADD_INTERNAL_NOTE': {
      const note = stored.note as StoredPart;
      const parsed: AutomationNote = note.source === 'TEXT' ? { source: 'TEXT', text: note.text as string } : { source: 'QUICK_REPLY', quickReplyId: idFromRequired(note.quickReplyId) };
      return { type: 'ADD_INTERNAL_NOTE', note: parsed };
    }
    case 'NOTIFY_AGENTS':
      return { type: 'NOTIFY_AGENTS', recipients: recipientsFrom(stored.recipients as StoredPart), text: stored.text as string };
    default:
      return { ...stored } as unknown as AutomationAction;
  }
}

export function toDocument(s: AutomationRuleSnapshot): Omit<AutomationRuleDoc, 'version' | 'tenantId'> {
  return {
    _id: toBinary(s.id),
    productId: toBinary(s.productId),
    name: s.name,
    enabled: s.enabled,
    trigger: triggerTo(s.trigger),
    conditions: { all: s.conditions.all.map(conditionTo), any: s.conditions.any.map(conditionTo) },
    actions: s.actions.map(actionTo),
    stopProcessing: s.stopProcessing,
    createdAt: s.createdAt,
    updatedAt: s.updatedAt,
  };
}

export function toAggregate(doc: AutomationRuleDoc): AutomationRule {
  return AutomationRule.fromSnapshot({
    id: fromBinary(doc._id),
    version: doc.version,
    productId: fromBinary(doc.productId),
    name: doc.name,
    enabled: doc.enabled || doc.activation === PENDING_ACTIVATION, // ADR-0085 §9: a rule pending activation is on for this release
    trigger: triggerFrom(doc.trigger),
    conditions: { all: doc.conditions.all.map(conditionFrom), any: doc.conditions.any.map(conditionFrom) },
    actions: doc.actions.map(actionFrom),
    stopProcessing: doc.stopProcessing,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  });
}
