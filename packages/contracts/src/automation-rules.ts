import { z } from 'zod';
import { pageCursorSchema, pageLimitSchema } from './pagination.js';

const id = z.uuid();
const instant = z.iso.datetime();
const statusCategory = z.enum(['NEW', 'OPEN', 'WAITING_CUSTOMER', 'ON_HOLD', 'SOLVED', 'CLOSED']);
const priority = z.enum(['LOW', 'NORMAL', 'HIGH', 'URGENT']);
const operator = z.enum(['IS', 'IS_NOT']);

// Coarse bounds on the wire: the domain counts characters (100 for a name, 5,000 for a note, 500 for a notice to agents, 2,000 for a customer notice), bounds
// how many conditions and actions a rule holds, and names the part it refuses (422 `INVALID_AUTOMATION_RULE` with `field` and `reason`).
const name = z.string().max(400);
const noteText = z.string().max(20_000);
const agentNoticeText = z.string().max(2_000);
const template = z.string().max(8_000);

/**
 * ADR-0085 §1: what happens to a ticket that makes a rule by event look at it. ADR-0095 sections 6 and 10: a ticket opened by a move, or by a split from
 * another product, has its own trigger in the destination, and «ticket creado» does not run on it. ADR-0118 §13: a change of the custom field values.
 */
export const automationEventSchema = z.enum([
  'TICKET_CREATED',
  'CUSTOMER_REPLIED',
  'STATUS_CHANGED',
  'ASSIGNEE_CHANGED',
  'PRIORITY_CHANGED',
  'TOPIC_CHANGED',
  'SLA_BREACHED',
  'ESCALATION_CREATED',
  'TICKET_CREATED_BY_MOVE',
  'TICKET_CREATED_BY_SPLIT_TO_PRODUCT',
  /** ADR-0118 §13: «Campos modificados», any change of the ticket's custom field values. */
  'CUSTOM_FIELDS_CHANGED',
  /**
   * ADR-0149 §1: «Derivación a un equipo», each time the ticket reaches a team: an escalation opened with it, the ticket linked to an open escalation, or an
   * escalation of it redirected to another team. Unlike `ESCALATION_CREATED` (once per escalation window), it runs again for each one.
   */
  'ESCALATED_TO_TEAM',
  /**
   * ADR-0151 §1: «Se abre una solicitud interna», each time an internal request to another product is opened from a ticket of the rule's product. The rule acts
   * on that origin ticket, once per request.
   */
  'INTERNAL_REQUEST_OPENED',
  /**
   * ADR-0154 §3: «Termina el ticket de origen», each time the origin ticket of an internal request is solved, closed or discarded (`ORIGIN_TICKET_STATE` tells
   * which). The rule runs in the product of the dependent ticket and acts on it, once per open request; unlike the other triggers it runs even when an automation
   * made the change to the origin ticket (the exception to «sin encadenar», ADR-0085 §4).
   */
  'ORIGIN_TICKET_ENDED',
]);

/** ADR-0154 §1: how an origin ticket ends: it is solved, it is closed or it is discarded. */
export const originTicketStateSchema = z.enum(['SOLVED', 'CLOSED', 'DISCARDED']);
export type OriginTicketState = z.infer<typeof originTicketStateSchema>;

/**
 * ADR-0085 §1: a rule by event, or by time: on the hourly check, the tickets that are not closed, discarded nor in triage and have been in their CURRENT status
 * for `after`. `status` narrows it to a category (never `CLOSED`) and, optionally, one status of it by id; `null` is any status.
 */
export const automationTriggerSchema = z
  .discriminatedUnion('type', [
    z.strictObject({ type: z.literal('EVENT'), event: automationEventSchema }),
    z.strictObject({
      type: z.literal('TIME'),
      after: z.strictObject({ amount: z.number().int(), unit: z.enum(['MINUTES', 'HOURS', 'DAYS']) }),
      status: z.strictObject({ category: statusCategory, statusId: id.nullable() }).nullable(),
    }),
  ])
  .meta({ id: 'AutomationTrigger' });
export type AutomationTrigger = z.infer<typeof automationTriggerSchema>;

/**
 * ADR-0085 §2: one test of a ticket. References are ids: a status by its id, never by its name (golden rule 5). `null` is "none" (no topic, no assignee, no
 * company). The SLA is how one customer clock stands, as its badge says it (ADR-0058 §4). The origin is where the ticket came from: a new request, the
 * follow-up of a closed ticket, a split out of a message of another one (ADR-0035), a move from another product (ADR-0095) or an import from another help desk
 * (ADR-0078).
 */
export const automationConditionSchema = z
  .discriminatedUnion('field', [
    z.strictObject({ field: z.literal('CHANNEL'), operator, value: z.enum(['WEB', 'EMAIL', 'API', 'INTERNAL']) }),
    z.strictObject({ field: z.literal('ORIGIN'), operator, value: z.enum(['NEW', 'FOLLOW_UP', 'SPLIT', 'MOVED', 'IMPORTED']) }),
    z.strictObject({ field: z.literal('TOPIC'), operator, value: id.nullable() }),
    z.strictObject({ field: z.literal('PRIORITY'), operator, value: priority }),
    z.strictObject({ field: z.literal('ASSIGNEE'), operator, value: id.nullable() }),
    z.strictObject({ field: z.literal('OWNER_TEAM'), operator, value: id }),
    /**
     * ADR-0149 §2: «Equipo de la derivación», the team the ticket reached in the event that ran the rule, by id. Only with the trigger `ESCALATED_TO_TEAM`
     * (422 `INVALID_AUTOMATION_RULE`, `field: conditions`, with any other).
     */
    z.strictObject({ field: z.literal('ESCALATION_TEAM'), operator, value: id }),
    /**
     * ADR-0151 §2: «Producto de la solicitud», the product the internal request that ran the rule was opened to, by id. Only with the trigger
     * `INTERNAL_REQUEST_OPENED` (422 `INVALID_AUTOMATION_RULE`, `field: conditions`, with any other, or with a product that does not exist in the organization or
     * is the rule's own).
     */
    z.strictObject({ field: z.literal('INTERNAL_REQUEST_PRODUCT'), operator, value: id }),
    /**
     * ADR-0154 §4: «Estado del ticket de origen», the state the origin ticket ended in (`SOLVED`, `CLOSED` or `DISCARDED`). Only with the trigger
     * `ORIGIN_TICKET_ENDED` (422 `INVALID_AUTOMATION_RULE`, `field: conditions`, with any other).
     */
    z.strictObject({ field: z.literal('ORIGIN_TICKET_STATE'), operator, value: originTicketStateSchema }),
    z.strictObject({ field: z.literal('COMPANY'), operator, value: id.nullable() }),
    z.strictObject({ field: z.literal('SLA'), operator, clock: z.enum(['FIRST_RESPONSE', 'RESOLUTION']), value: z.enum(['ON_TIME', 'AT_RISK', 'BREACHED', 'PAUSED', 'MET', 'STOPPED']) }),
    z.strictObject({ field: z.literal('STATUS_CATEGORY'), operator, value: statusCategory }),
    z.strictObject({ field: z.literal('STATUS'), operator, value: id }),
    /** ADR-0091 §5: the ticket has (`IS`) or has not (`IS_NOT`) this tag of the product's catalog. */
    z.strictObject({ field: z.literal('TICKET_TAG'), operator, value: id }),
    /** ADR-0091 §5: the ticket's company has (`IS`) or has not (`IS_NOT`) this tag in the rule's product, as it is now; a ticket without company has none. */
    z.strictObject({ field: z.literal('COMPANY_TAG'), operator, value: id }),
    /**
     * ADR-0116 §14: the ticket entered (`IS`) or did not enter (`IS_NOT`) through this alias of a product group, by its id and never its label. Only an alias
     * that points at the rule's product; a ticket without an alias never IS one.
     */
    z.strictObject({ field: z.literal('ALIAS'), operator, value: id }),
    /**
     * ADR-0145 §1: whether the ticket misses a required field of its form the customer is asked for: one only the person knows (filled by hand, its options not
     * the product's). A required field the product suggests, signs the options of or sends as context never counts.
     */
    z.strictObject({ field: z.literal('CUSTOMER_REQUIRED_FIELDS'), operator, value: z.enum(['MISSING', 'COMPLETE']) }),
    /**
     * ADR-0118 §13: a custom field of the rule's product, by id. A SELECT and a CHECKBOX take `IS` / `IS_NOT`, a MULTI_SELECT `CONTAINS`, a NUMBER `IS`, `GT`
     * or `LT`; never a CONTEXT field the page reports (unsigned). The catalog decides when the rule is saved (422 `AUTOMATION_RULE_CUSTOM_FIELD_UNAVAILABLE`
     * for a field the rule cannot test, `INVALID_AUTOMATION_RULE` for an operator or value its type does not take). A field archived later never matches.
     */
    z.strictObject({
      field: z.literal('CUSTOM_FIELD'),
      fieldId: id,
      operator: z.enum(['IS', 'IS_NOT', 'CONTAINS', 'GT', 'LT']),
      value: z.union([z.string().min(1).max(100), z.number(), z.boolean()]),
    }),
  ])
  .meta({ id: 'AutomationCondition' });
export type AutomationCondition = z.infer<typeof automationConditionSchema>;

/** ADR-0085 §2, as Zendesk: every condition of `all` holds, and one of `any` when it has some. Both empty: every ticket the trigger reaches. */
export const automationConditionsSchema = z.strictObject({ all: z.array(automationConditionSchema).max(100), any: z.array(automationConditionSchema).max(100) }).meta({ id: 'AutomationConditions' });

const setStatusCategoryAction = z.strictObject({ type: z.literal('SET_STATUS_CATEGORY'), category: statusCategory });
const setStatusAction = z.strictObject({ type: z.literal('SET_STATUS'), statusId: id });

/**
 * ADR-0085 §3: what a rule does, each through the same use case as by hand, with the rule's actor. The status is set by category (ADR-0084 §3) or by
 * its id (ADR-0144); a topic is never removed. A note is written in the rule or taken from an active PRODUCT quick reply of the product, and never reaches the customer. The customer notice
 * is a system notice from an admin template whose placeholders are `automationNoticePlaceholdersFor(event)` (`automation-notice-placeholders.ts`:
 * `{{ticket.subject}}` only on `TICKET_CREATED`, `{{ticket.previousNumber}}` only on the two triggers of ADR-0095): never message content nor internal data
 * (golden rule 1).
 */
export const automationActionSchema = z
  .discriminatedUnion('type', [
    z.strictObject({ type: z.literal('SET_ASSIGNEE'), agentId: id.nullable() }),
    z.strictObject({ type: z.literal('SET_PRIORITY'), priority }),
    z.strictObject({ type: z.literal('SET_TOPIC'), topicId: id }),
    setStatusCategoryAction,
    z.strictObject({
      type: z.literal('ADD_INTERNAL_NOTE'),
      note: z.discriminatedUnion('source', [z.strictObject({ source: z.literal('TEXT'), text: noteText }), z.strictObject({ source: z.literal('QUICK_REPLY'), quickReplyId: id })]),
    }),
    z.strictObject({
      type: z.literal('NOTIFY_AGENTS'),
      recipients: z.discriminatedUnion('kind', [
        z.strictObject({ kind: z.literal('ASSIGNEE') }),
        /** The ticket's owner team when the rule runs (decision 2a of 2026-10-24); `TEAM` names one of the product. */
        z.strictObject({ kind: z.literal('OWNER_TEAM') }),
        z.strictObject({ kind: z.literal('TEAM'), teamId: id }),
        z.strictObject({ kind: z.literal('AGENTS'), agentIds: z.array(id).max(200) }),
      ]),
      text: agentNoticeText,
    }),
    z.strictObject({ type: z.literal('SEND_CUSTOMER_NOTICE'), template }),
    /**
     * ADR-0091 §5: add or remove one ACTIVE tag of the product's catalog on the ticket, through the same use case as by hand. A tag archived after the rule was
     * written is logged in the rule's history as `REFUSED` with `TAG_NOT_AVAILABLE`. A rule never changes a company's tags.
     */
    z.strictObject({ type: z.literal('ADD_TICKET_TAG'), tagId: id }),
    z.strictObject({ type: z.literal('REMOVE_TICKET_TAG'), tagId: id }),
    /**
     * ADR-0144 §1, §2: puts the ticket in one ACTIVE status of the product, by its id and along an edge of the ticket's own workflow version. A rule has one status
     * action, this one or `SET_STATUS_CATEGORY` (422 `INVALID_AUTOMATION_RULE` otherwise). What the workflow does not allow is logged as `REFUSED`.
     */
    setStatusAction,
  ])
  .meta({ id: 'AutomationAction' });
export type AutomationAction = z.infer<typeof automationActionSchema>;

const definition = {
  name,
  trigger: automationTriggerSchema,
  conditions: automationConditionsSchema,
  actions: z.array(automationActionSchema).max(50),
  /** «No seguir con las demás» (§4). */
  stopProcessing: z.boolean(),
};

/** `POST /v1/products/:productId/automation-rules` (ADR-0085 §7): a new rule, last in the product's list; off unless `enabled` says otherwise. STRICT. */
export const createAutomationRuleRequestSchema = z.strictObject({ ...definition, enabled: z.boolean().optional() }).meta({ id: 'CreateAutomationRuleRequest' });
export type CreateAutomationRuleRequest = z.infer<typeof createAutomationRuleRequestSchema>;

export const automationRuleCreatedSchema = z.object({ id, version: z.number().int().min(1) }).meta({ id: 'AutomationRuleCreated' });
export type AutomationRuleCreated = z.infer<typeof automationRuleCreatedSchema>;

/** `PUT /v1/products/:productId/automation-rules/:ruleId`: the whole definition, at the `expectedVersion` the admin edited (409 `CONCURRENT_MODIFICATION` otherwise). STRICT. */
export const updateAutomationRuleRequestSchema = z.strictObject({ ...definition, expectedVersion: z.number().int().min(1) }).meta({ id: 'UpdateAutomationRuleRequest' });
export type UpdateAutomationRuleRequest = z.infer<typeof updateAutomationRuleRequestSchema>;

/** The version a write left: of the rule after an update, of the product's order after a reorder. */
export const automationVersionSchema = z.object({ version: z.number().int().min(0) }).meta({ id: 'AutomationVersion' });
export type AutomationVersion = z.infer<typeof automationVersionSchema>;

/** One rule as the automations screen reads it: its definition, whether it runs, its `position` in the product's list (from 0) and the `version` to edit it at. */
export const automationRuleSchema = z
  .object({
    id,
    productId: id,
    name: z.string(),
    enabled: z.boolean(),
    position: z.number().int().min(0),
    trigger: automationTriggerSchema,
    conditions: automationConditionsSchema,
    actions: z.array(automationActionSchema),
    stopProcessing: z.boolean(),
    version: z.number().int().min(1),
    createdAt: instant,
    updatedAt: instant,
  })
  .meta({ id: 'AutomationRule' });
export type AutomationRule = z.infer<typeof automationRuleSchema>;

/** A rule in the list, with when it last applied to a ticket (ADR-0148 §3): `null` when its history, which keeps 90 days, has no run. */
export const automationRuleListItemSchema = z.object({ ...automationRuleSchema.shape, lastRanAt: instant.nullable() }).meta({ id: 'AutomationRuleListItem' });
export type AutomationRuleListItem = z.infer<typeof automationRuleListItemSchema>;

/** `GET /v1/products/:productId/automation-rules`: every rule of the product in the order they apply, and the `version` of that order (what a reorder names). No pages: there is no limit of rules (§7), and a product keeps few. */
export const automationRuleListSchema = z.object({ items: z.array(automationRuleListItemSchema), version: z.number().int().min(0) }).meta({ id: 'AutomationRuleList' });
export type AutomationRuleList = z.infer<typeof automationRuleListSchema>;

/** `GET /v1/products/:productId/automation-rules/labels`: id and name of each rule, for agents who work in the product (ADR-0085 §5). */
export const automationRuleLabelSchema = z.strictObject({ id, name }).meta({ id: 'AutomationRuleLabel' });
export type AutomationRuleLabel = z.infer<typeof automationRuleLabelSchema>;
export const automationRuleLabelListSchema = z.strictObject({ items: z.array(automationRuleLabelSchema) }).meta({ id: 'AutomationRuleLabelList' });
export type AutomationRuleLabelList = z.infer<typeof automationRuleLabelListSchema>;

/**
 * `POST /v1/products/:productId/automation-rules/reorder` (ADR-0085 §4, §7): every rule of the product, first to last, at the `expectedVersion` of the order the
 * admin saw (0 for a product without rules). A rule created, deleted or a reorder made since is 409 `CONCURRENT_MODIFICATION`; a list that is not every rule once
 * is 422 `AUTOMATION_RULE_ORDER_MISMATCH`. STRICT.
 */
export const reorderAutomationRulesRequestSchema = z.strictObject({ ruleIds: z.array(id).max(10_000), expectedVersion: z.number().int().min(0) }).meta({ id: 'ReorderAutomationRulesRequest' });
export type ReorderAutomationRulesRequest = z.infer<typeof reorderAutomationRulesRequestSchema>;

/**
 * `POST /v1/products/:productId/automation-rules/status-check` (ADR-0144 §4): the parts of a rule, saved or not, that decide from which statuses its status action
 * works. Read only: saving and enabling never ask it. STRICT.
 */
export const checkAutomationStatusRequestSchema = z
  .strictObject({ trigger: automationTriggerSchema, conditions: automationConditionsSchema, action: z.discriminatedUnion('type', [setStatusCategoryAction, setStatusAction]) })
  .meta({ id: 'CheckAutomationStatusRequest' });
export type CheckAutomationStatusRequest = z.infer<typeof checkAutomationStatusRequestSchema>;

/**
 * Whether the status action works in the CURRENT version of the product's flow from at least one status the rule may start from. When it works from none, `reason`
 * says why: no transition gets to that status or category, several get to the category (name one status instead), or the one that does asks for a role, a team or
 * to be the assignee, which no automation is. `null` when it works.
 */
export const automationStatusCheckSchema = z
  .object({ works: z.boolean(), reason: z.enum(['NO_TRANSITION', 'SEVERAL_TRANSITIONS', 'TRANSITION_HAS_CONDITIONS']).nullable() })
  .meta({ id: 'AutomationStatusCheck' });
export type AutomationStatusCheck = z.infer<typeof automationStatusCheckSchema>;

/** The type of every action a rule can hold, taken from `automationActionSchema` itself so that a run's actions never drift from the rule's. */
const automationActionTypeSchema = z.enum(automationActionSchema.options.map((option) => option.shape.type.value) as [AutomationAction['type'], ...AutomationAction['type'][]]);

/** `GET /v1/products/:productId/automation-rules/:ruleId/runs`: a page of the rule's history, newest first. STRICT. */
export const listAutomationRuleRunsQuerySchema = z.strictObject({ limit: pageLimitSchema, cursor: pageCursorSchema }); // no component of its own: the query's properties become the parameters

/** What one action of a rule did, or would do in a trial. */
const automationActionRunSchema = z.object({
  type: automationActionTypeSchema,
  outcome: z.enum(['DONE', 'UNCHANGED', 'REFUSED']),
  code: z.string().optional(),
  change: z.object({ from: z.string().nullable(), to: z.string().nullable() }).optional(),
});

/**
 * One application of a rule to a ticket (ADR-0085 §7): when it ran, on which ticket, on what event (`null` for a rule by time, which runs on the hourly check),
 * and what each action did, in the rule's order: `DONE`,
 * `UNCHANGED` (the ticket already was so) or `REFUSED` with the stable `code` of what refused it (`AUTOMATION_CHANGE_LIMIT_REACHED` once the ticket made the
 * limit of automatic changes). An action that sets a field carries its `change` (ADR-0148): the ids or codes it went from and to, the same one when it was
 * `UNCHANGED`, `null` for none; a run logged before has none. The `ticket` is named as the reader sees it now, `null` for one they do not read or that is gone.
 */
export const automationRuleRunSchema = z
  .object({
    id,
    ticketId: id,
    /** `contentWithheld`: its data are frozen, and `subject` is `null` for that (ADR-0191 §5). */
    ticket: z.object({ number: z.string(), subject: z.string().nullable(), contentWithheld: z.literal(true).optional() }).nullable(),
    event: automationEventSchema.nullable(),
    ranAt: instant,
    actions: z.array(automationActionRunSchema),
  })
  .meta({ id: 'AutomationRuleRun' });
export type AutomationRuleRun = z.infer<typeof automationRuleRunSchema>;

export const automationRuleRunListSchema = z.object({ items: z.array(automationRuleRunSchema), nextCursor: z.string().nullable() }).meta({ id: 'AutomationRuleRunList' });
export type AutomationRuleRunList = z.infer<typeof automationRuleRunListSchema>;

/**
 * `POST /v1/products/:productId/automation-rules/trial` (ADR-0148 §4): «Probar con un ticket». The parts of a rule, saved or not, that decide what it does, and
 * the number of a ticket of the product (`IBU-1042`, in any case). Read only: nothing is changed, sent nor logged. STRICT.
 */
export const tryAutomationRuleRequestSchema = z
  .strictObject({
    ticketNumber: z.string().trim().min(1).max(50),
    rule: z.strictObject({ trigger: definition.trigger, conditions: definition.conditions, actions: definition.actions }),
    /** ADR-0149 §4: for a rule by «Derivación a un equipo», the team the tried escalation reached. Without it, «Equipo de la derivación» never holds. */
    escalationTeamId: id.optional(),
    /** ADR-0151 §4: for a rule by «Se abre una solicitud interna», the product the tried request was opened to. Without it, «Producto de la solicitud» never holds. */
    internalRequestProductId: id.optional(),
    /** ADR-0154 §6: for a rule by «Termina el ticket de origen», the state the tried origin ticket ended in. Without it, «Estado del ticket de origen» never holds, with `IS` or `IS_NOT`. */
    originState: originTicketStateSchema.optional(),
  })
  .meta({ id: 'TryAutomationRuleRequest' });
export type TryAutomationRuleRequest = z.infer<typeof tryAutomationRuleRequestSchema>;

/**
 * Whether a condition holds and the `actual` value of the ticket, by id or code: every tag for a condition on tags, `null` for none. `actual` is absent when the
 * ticket does not have it at all (an SLA clock it does not measure, a custom field that is gone), so the condition never holds.
 */
const automationConditionTrialSchema = z.object({ holds: z.boolean(), actual: z.union([z.string(), z.number(), z.boolean(), z.array(z.string())]).nullable().optional() }).meta({ id: 'AutomationConditionTrial' });

/**
 * What the rule would do to the ticket as it is now, as if its event had just happened. `conditions` follow the rule's order; `time` is what a rule by time asks of
 * the status besides them, `null` for a rule by event. `actions` are what each action would do, in order, with the codes of a run's history (and, for the customer
 * notice, why it would not leave); empty when the rule does not apply.
 */
export const automationRuleTrialSchema = z
  .object({
    ticket: z.object({ id, number: z.string(), subject: z.string().nullable() }),
    applies: z.boolean(),
    time: z.object({ inStatus: z.boolean(), longEnough: z.boolean(), statusId: id, statusCategory, statusEnteredAt: instant }).nullable(),
    conditions: z.object({ all: z.array(automationConditionTrialSchema), any: z.array(automationConditionTrialSchema) }),
    actions: z.array(automationActionRunSchema),
    /**
     * ADR-0154 §6: why the rule would not run at all, when it is not about a condition. `TRIGGER_NEVER_RUNS_ON_TICKET`: the trigger «Termina el ticket de origen» never
     * runs on a ticket that was not opened by an internal request. Absent otherwise.
     */
    reason: z.enum(['TRIGGER_NEVER_RUNS_ON_TICKET']).optional(),
  })
  .meta({ id: 'AutomationRuleTrial' });
export type AutomationRuleTrial = z.infer<typeof automationRuleTrialSchema>;
