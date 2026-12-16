import { z } from 'zod';

/**
 * ADR-0085: the bodies the BFF accepts for automation rules. Keep aligned with `packages/contracts/src/automation-rules.ts` (the admin cannot import contracts).
 */
const id = z.uuid();
const statusCategory = z.enum(['NEW', 'OPEN', 'WAITING_CUSTOMER', 'ON_HOLD', 'SOLVED', 'CLOSED']);
const priority = z.enum(['LOW', 'NORMAL', 'HIGH', 'URGENT']);
const operator = z.enum(['IS', 'IS_NOT']);
/** Same ceiling as `MAX_TIME_TRIGGER_MINUTES` in the automations domain (365 days). */
const MAX_TIME_TRIGGER_MINUTES = 365 * 24 * 60;
const minutesPerTimeUnit = { MINUTES: 1, HOURS: 60, DAYS: 1440 } as const;
const automationTimeThresholdSchema = z
  .strictObject({ amount: z.number().int().min(1), unit: z.enum(['MINUTES', 'HOURS', 'DAYS']) })
  .superRefine((after, ctx) => {
    if (after.amount * minutesPerTimeUnit[after.unit] > MAX_TIME_TRIGGER_MINUTES) {
      ctx.addIssue({ code: 'custom', message: 'OUT_OF_RANGE', path: ['amount'] });
    }
  });
const name = z.string().trim().min(1).max(400);
const noteText = z.string().max(20_000);
const agentNoticeText = z.string().max(2_000);
const template = z.string().max(8_000);

const automationEventSchema = z.enum([
  'TICKET_CREATED',
  'CUSTOMER_REPLIED',
  'STATUS_CHANGED',
  'ASSIGNEE_CHANGED',
  'PRIORITY_CHANGED',
  'TOPIC_CHANGED',
  'SLA_BREACHED',
  'ESCALATION_CREATED',
  'ESCALATED_TO_TEAM', // ADR-0149
  'TICKET_CREATED_BY_MOVE', // ADR-0095 section 6
  'TICKET_CREATED_BY_SPLIT_TO_PRODUCT', // ADR-0095 section 10
  'CUSTOM_FIELDS_CHANGED', // ADR-0118 §13: «Campos modificados»
  'INTERNAL_REQUEST_OPENED', // ADR-0151
  'ORIGIN_TICKET_ENDED', // ADR-0154
]);

const automationTriggerSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('EVENT'), event: automationEventSchema }),
  z.strictObject({
    type: z.literal('TIME'),
    after: automationTimeThresholdSchema,
    status: z.strictObject({ category: statusCategory, statusId: id.nullable() }).nullable(),
  }),
]);

const automationConditionSchema = z.discriminatedUnion('field', [
  z.strictObject({ field: z.literal('CHANNEL'), operator, value: z.enum(['WEB', 'EMAIL', 'API', 'INTERNAL']) }),
  z.strictObject({ field: z.literal('ORIGIN'), operator, value: z.enum(['NEW', 'FOLLOW_UP', 'SPLIT', 'MOVED', 'IMPORTED']) }),
  z.strictObject({ field: z.literal('TOPIC'), operator, value: id.nullable() }),
  z.strictObject({ field: z.literal('PRIORITY'), operator, value: priority }),
  z.strictObject({ field: z.literal('ASSIGNEE'), operator, value: id.nullable() }),
  z.strictObject({ field: z.literal('OWNER_TEAM'), operator, value: id }),
  z.strictObject({ field: z.literal('ESCALATION_TEAM'), operator, value: id }), // ADR-0149 §2
  z.strictObject({ field: z.literal('INTERNAL_REQUEST_PRODUCT'), operator, value: id }), // ADR-0151 §2
  z.strictObject({ field: z.literal('ORIGIN_TICKET_STATE'), operator, value: z.enum(['SOLVED', 'CLOSED', 'DISCARDED']) }), // ADR-0154 §4
  z.strictObject({ field: z.literal('COMPANY'), operator, value: id.nullable() }),
  z.strictObject({ field: z.literal('SLA'), operator, clock: z.enum(['FIRST_RESPONSE', 'RESOLUTION']), value: z.enum(['ON_TIME', 'AT_RISK', 'BREACHED', 'PAUSED', 'MET', 'STOPPED']) }),
  z.strictObject({ field: z.literal('STATUS_CATEGORY'), operator, value: statusCategory }),
  z.strictObject({ field: z.literal('STATUS'), operator, value: id }),
  // ADR-0091 §5: IS reads "has the tag", IS_NOT "has not".
  z.strictObject({ field: z.literal('TICKET_TAG'), operator, value: id }),
  z.strictObject({ field: z.literal('COMPANY_TAG'), operator, value: id }),
  // ADR-0116 §14: the alias the ticket entered through, by id (never its label); whether it points at the product is the API's to check.
  z.strictObject({ field: z.literal('ALIAS'), operator, value: id }),
  // ADR-0145 §1: whether the customer still owes a required field of the form; which fields count is the API's.
  z.strictObject({ field: z.literal('CUSTOMER_REQUIRED_FIELDS'), operator, value: z.enum(['MISSING', 'COMPLETE']) }),
  // ADR-0118 §13: a custom field of the product by id; which operator its type takes is the API's to check.
  z.strictObject({
    field: z.literal('CUSTOM_FIELD'),
    fieldId: id,
    operator: z.enum(['IS', 'IS_NOT', 'CONTAINS', 'GT', 'LT']),
    value: z.union([z.string().min(1).max(100), z.number(), z.boolean()]),
  }),
]);

const automationConditionsSchema = z.strictObject({ all: z.array(automationConditionSchema).max(100), any: z.array(automationConditionSchema).max(100) });

const setStatusCategoryAction = z.strictObject({ type: z.literal('SET_STATUS_CATEGORY'), category: statusCategory });
const setStatusAction = z.strictObject({ type: z.literal('SET_STATUS'), statusId: id });

const automationActionSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('SET_ASSIGNEE'), agentId: id.nullable() }),
  z.strictObject({ type: z.literal('SET_PRIORITY'), priority }),
  z.strictObject({ type: z.literal('SET_TOPIC'), topicId: id }),
  setStatusCategoryAction,
  setStatusAction, // ADR-0144
  z.strictObject({
    type: z.literal('ADD_INTERNAL_NOTE'),
    note: z.discriminatedUnion('source', [z.strictObject({ source: z.literal('TEXT'), text: noteText }), z.strictObject({ source: z.literal('QUICK_REPLY'), quickReplyId: id })]),
  }),
  z.strictObject({
    type: z.literal('NOTIFY_AGENTS'),
    recipients: z.discriminatedUnion('kind', [
      z.strictObject({ kind: z.literal('ASSIGNEE') }),
      z.strictObject({ kind: z.literal('OWNER_TEAM') }),
      z.strictObject({ kind: z.literal('TEAM'), teamId: id }),
      z.strictObject({ kind: z.literal('AGENTS'), agentIds: z.array(id).max(200) }),
    ]),
    text: agentNoticeText,
  }),
  z.strictObject({ type: z.literal('SEND_CUSTOMER_NOTICE'), template }),
  z.strictObject({ type: z.literal('ADD_TICKET_TAG'), tagId: id }),
  z.strictObject({ type: z.literal('REMOVE_TICKET_TAG'), tagId: id }),
]);

const definition = {
  name,
  trigger: automationTriggerSchema,
  conditions: automationConditionsSchema,
  actions: z.array(automationActionSchema).max(50),
  stopProcessing: z.boolean(),
};

export const createAutomationRuleBody = z.strictObject({ ...definition, enabled: z.boolean().optional() });
export const updateAutomationRuleBody = z.strictObject({ ...definition, expectedVersion: z.number().int().min(1) });
export const reorderAutomationRulesBody = z.strictObject({ ruleIds: z.array(id).max(10_000), expectedVersion: z.number().int().min(0) });

/** ADR-0144 §4: the parts of a rule, saved or not, that decide whether its status action works. */
export const checkAutomationStatusBody = z.strictObject({
  trigger: automationTriggerSchema,
  conditions: automationConditionsSchema,
  action: z.discriminatedUnion('type', [setStatusCategoryAction, setStatusAction]),
});

/** ADR-0148 §4: a rule, saved or not, by the parts that decide what it does, and the number of the ticket it is tried on. */
export const tryAutomationRuleBody = z.strictObject({
  ticketNumber: z.string().trim().min(1).max(50),
  rule: z.strictObject({ trigger: definition.trigger, conditions: definition.conditions, actions: definition.actions }),
  /** ADR-0149 §4: the team the tried escalation reached, for a rule by «Se deriva a un equipo». */
  escalationTeamId: id.optional(),
  /** ADR-0151 §4: the product the tried internal request went to, for a rule by «Se abre una solicitud interna». */
  internalRequestProductId: id.optional(),
  /** ADR-0154 §6: the state the tried origin ticket ended in, for a rule by «Termina el ticket de origen». */
  originState: z.enum(['SOLVED', 'CLOSED', 'DISCARDED']).optional(),
});

export const automationRuleRunsQuery = z.object({ limit: z.coerce.number().int().min(1).max(100).optional(), cursor: z.string().min(1).max(200).optional() }).strict();
