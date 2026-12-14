import { StatusCategory } from '../../shared/kernel/status-category.js';
import { inTimeRuleScope } from './automation-conditions.js';
import { AutomationEvent } from './automation-rule.js';
import type { AutomationCondition, AutomationStatusAction, AutomationStatusScope, AutomationTrigger } from './automation-rule.js';

export interface AutomationFlowStatus {
  readonly statusId: string;
  readonly category: StatusCategory;
}

/** One version of a product's workflow as a status action reads it (ADR-0144 §3): ids and categories, never a name (golden rule 5). */
export interface AutomationFlow {
  /** Every status of the product, archived ones too (a condition may name one), in the catalog's order. */
  readonly statuses: readonly AutomationFlowStatus[];
  /** The status a new ticket of the product starts in. */
  readonly startStatusId: string;
  /** The edges of the version to an ACTIVE status. `asksWhoMoves`: it asks for a role, a team or to be the assignee, so no automation takes it. */
  readonly transitions: readonly { readonly fromStatusId: string; readonly toStatusId: string; readonly asksWhoMoves: boolean }[];
}

/** Why a status action cannot work from a status (ADR-0144 §4), from the least to the most useful to somebody who must fix the rule. */
const OBSTACLES = ['NO_TRANSITION', 'TRANSITION_HAS_CONDITIONS', 'SEVERAL_TRANSITIONS'] as const;
export type AutomationStatusObstacle = (typeof OBSTACLES)[number];

/** The events that open a ticket: it is in the initial status of its product when the rule runs. */
const CREATION_EVENTS: ReadonlySet<AutomationEvent> = new Set([AutomationEvent.TICKET_CREATED, AutomationEvent.TICKET_CREATED_BY_MOVE, AutomationEvent.TICKET_CREATED_BY_SPLIT_TO_PRODUCT]);

const meets = (status: AutomationFlowStatus, action: AutomationStatusAction): boolean =>
  action.type === 'SET_STATUS' ? status.statusId === action.statusId : status.category === action.category;

/** Whether a condition admits a ticket in that status: one on anything else than its status says nothing of it. */
function admits(condition: AutomationCondition, status: AutomationFlowStatus): boolean {
  if (condition.field !== 'STATUS' && condition.field !== 'STATUS_CATEGORY') return true;
  const same = condition.value === (condition.field === 'STATUS' ? status.statusId : status.category);
  return condition.operator === 'IS' ? same : !same;
}

function startsFrom(trigger: AutomationTrigger, flow: AutomationFlow, status: AutomationFlowStatus): boolean {
  if (trigger.type === 'TIME') return inTimeRuleScope(trigger, { statusId: status.statusId, statusCategory: status.category });
  return !CREATION_EVENTS.has(trigger.event) || status.statusId === flow.startStatusId;
}

/**
 * ADR-0144 §3: the statuses a ticket may be in when the rule runs, as far as its trigger and its «all» conditions say. The ones that already meet the action do
 * not count (it changes nothing there), and the «any» conditions are not looked at. A rule on a new ticket starts from the initial status, whatever it tests.
 */
function originsOf(flow: AutomationFlow, scope: AutomationStatusScope): readonly AutomationFlowStatus[] {
  const { trigger, conditions, action } = scope;
  const starts = flow.statuses.filter((status) => startsFrom(trigger, flow, status) && !meets(status, action));
  if (trigger.type === 'EVENT' && CREATION_EVENTS.has(trigger.event)) return starts;
  return starts.filter((status) => conditions.all.every((condition) => admits(condition, status)));
}

/**
 * ADR-0144 §3, THE criterion of both warnings (§4, §5) and for both status actions: what stops the action from a status, or `undefined` when it works. It says
 * what the use cases would do to a ticket there: the exact status needs its edge; the category needs exactly one edge to a status of it, whatever the edges ask
 * (`MoveTicketToCategory`); and the edge must ask nothing of who moves (`TicketAccessPolicy.canTransition`). A closed ticket never moves.
 */
function obstacleFrom(flow: AutomationFlow, origin: AutomationFlowStatus, action: AutomationStatusAction): AutomationStatusObstacle | undefined {
  if (origin.category === StatusCategory.CLOSED) return 'NO_TRANSITION';
  const targets = new Set(flow.statuses.filter((status) => meets(status, action)).map((status) => status.statusId));
  const edges = flow.transitions.filter((edge) => edge.fromStatusId === origin.statusId && targets.has(edge.toStatusId));
  if (edges.length === 0) return 'NO_TRANSITION';
  if (edges.length > 1) return 'SEVERAL_TRANSITIONS';
  return edges[0]?.asksWhoMoves === true ? 'TRANSITION_HAS_CONDITIONS' : undefined;
}

/**
 * ADR-0144 §4: why the status action of a rule works from NONE of its origin statuses in that version, or `undefined` when it works from some (normal in a rule
 * that names no status) or has none that counts (nothing to warn about). Origins may fail for different reasons: the answer is the one whose remedy helps most.
 */
export function statusActionObstacle(flow: AutomationFlow, scope: AutomationStatusScope): AutomationStatusObstacle | undefined {
  const obstacles = originsOf(flow, scope).map((origin) => obstacleFrom(flow, origin, scope.action));
  if (obstacles.includes(undefined)) return undefined;
  return OBSTACLES.findLast((obstacle) => obstacles.includes(obstacle));
}

/** ADR-0144 §5: the origin statuses the action works from in `current` and not in `draft`, even if it still works from others, in the order of the statuses. */
export function statusesLosingAction(current: AutomationFlow, draft: AutomationFlow, scope: AutomationStatusScope): readonly string[] {
  return originsOf(current, scope)
    .filter((origin) => obstacleFrom(current, origin, scope.action) === undefined && obstacleFrom(draft, origin, scope.action) !== undefined)
    .map((origin) => origin.statusId);
}
