import { AggregateRoot } from '../../shared/kernel/aggregate-root.js';
import { WORKING_PRODUCT_ROLES } from '../../shared/kernel/actor-ref.js';
import type { ProductRole } from '../../shared/kernel/actor-ref.js';
import type { DomainContext } from '../../shared/kernel/domain-context.js';
import { eventOf } from '../../shared/kernel/event-factory.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { StatusCategory } from '../../shared/kernel/status-category.js';
import { isCanonicalUuid } from '../../shared/kernel/uuid.js';
import { InvalidWorkflowDataError, ReopenStatusNotReferencedError, SolvedTransitionRequiresValidatorError, TransitionStatusNotAvailableError } from './workflow.errors.js';
import type { DefaultStatusKey } from './status-catalog.js';

/**
 * What must hold for a transition to run, evaluated by ticketing when a ticket moves (ADR-0002). Only the one that
 * golden rule 6 demands exists today; the others (resolution note, topic set) arrive with the use cases that need them.
 */
export const TransitionValidator = {
  NO_OPEN_ESCALATIONS: 'NO_OPEN_ESCALATIONS',
} as const;
export type TransitionValidator = (typeof TransitionValidator)[keyof typeof TransitionValidator];

/** Who may run a transition, as data (ADR-0002): ticketing evaluates it. Empty means "no restriction of that kind". */
export interface TransitionConditions {
  /** At least this product role; `null` for any agent that can work the ticket. */
  minimumRole: ProductRole | null;
  assigneeOnly: boolean;
  /** Members of any of these teams (of the same product: the use case checks); empty for any team. */
  teamIds: string[];
}

export interface TransitionInput {
  readonly fromStatusId: string;
  readonly toStatusId: string;
  readonly conditions?: Partial<TransitionConditions>;
  readonly validators?: readonly string[];
}

export interface TransitionSnapshot {
  fromStatusId: string;
  toStatusId: string;
  conditions: TransitionConditions;
  validators: TransitionValidator[];
}

export interface WorkflowSnapshot {
  id: string;
  version: number;
  productId: string;
  /** The version of the workflow (1, 2, ...) a ticket stores in `workflowVersion`. Not the aggregate's concurrency `version`. */
  number: number;
  transitions: TransitionSnapshot[];
  publishedAt: Date;
}

export interface PublishWorkflowInput {
  readonly productId: string;
  /**
   * The version the admin edited, `null` for the first one. The aggregate cannot know the previous version by itself,
   * so the caller states it (the use case checks it against the current one) and the new number is the next after it.
   */
  readonly basedOn: number | null;
  readonly transitions: readonly TransitionInput[];
}

/** What a workflow needs to know of the product's statuses: the category of an ACTIVE one, and which one holds the REOPEN role. `StatusCatalog` answers it. */
export interface ActiveStatusLookup {
  activeCategoryOf(statusId: string): StatusCategory | undefined;
  /** The status a customer message reopens a SOLVED ticket into (ADR-0035). */
  reopenStatusId(): string;
}

export const WORKFLOW_VERSION_PUBLISHED = 'products.workflow-version-published';

/**
 * The simple flow every product starts with (ADR-0020, version 1), as pairs of seeded status keys. Every move into a
 * SOLVED status also gets the open-escalations validator when the version is published (golden rule 6).
 */
export const DEFAULT_TRANSITIONS: ReadonlyArray<readonly [DefaultStatusKey, DefaultStatusKey]> = [
  ['NEW', 'IN_PROGRESS'],
  ['IN_PROGRESS', 'WAITING_CUSTOMER'],
  ['WAITING_CUSTOMER', 'IN_PROGRESS'], // includes the customer writing again
  ['IN_PROGRESS', 'INTERNAL_REVIEW'], // an escalation opens (sync)
  ['INTERNAL_REVIEW', 'IN_PROGRESS'], // returned to the help desk
  ['INTERNAL_REVIEW', 'PENDING_COMMUNICATION'], // an escalation is resolved (sync)
  ['PENDING_COMMUNICATION', 'IN_PROGRESS'],
  ['PENDING_COMMUNICATION', 'SOLVED'],
  ['IN_PROGRESS', 'SOLVED'],
  ['SOLVED', 'IN_PROGRESS'], // the customer writes again, or a manual reopening
  ['SOLVED', 'CLOSED'], // manual in Phase 1
  ['INFORMATION_REQUESTED', 'IN_PROGRESS'], // ADR-0125 §4: an agent takes it out by hand; the system moves need no edge
  ['INFORMATION_REQUESTED', 'SOLVED'],
];

const ROLES: readonly string[] = WORKING_PRODUCT_ROLES; // ADR-0121: a Lector never changes a status, so no edge requires VIEWER
const VALIDATORS: readonly string[] = Object.values(TransitionValidator);
const MAX_TRANSITIONS = 1000;
const unique = (values: readonly string[]): boolean => new Set(values).size === values.length;

/**
 * One published version of a product's workflow (ADR-0002): a graph of transitions between the product's statuses.
 * Versions are IMMUTABLE and insert-only: changing a flow publishes the next number, so a ticket keeps working on the
 * version it was created with. This aggregate is only the modeling and its invariants; evaluating conditions and
 * validators when a ticket moves is ticketing's job. Events carry ids and version numbers only.
 */
export class Workflow extends AggregateRoot<string> {
  private constructor(private readonly state: WorkflowSnapshot) {
    super(state.id, state.version);
  }

  static publish(
    input: PublishWorkflowInput,
    statuses: ActiveStatusLookup,
    ctx: DomainContext,
  ): Result<Workflow, InvalidWorkflowDataError | TransitionStatusNotAvailableError | SolvedTransitionRequiresValidatorError | ReopenStatusNotReferencedError> {
    if (!isCanonicalUuid(input.productId)) return Err(new InvalidWorkflowDataError('productId'));
    const basedOn = input.basedOn;
    if (basedOn !== null && (!Number.isSafeInteger(basedOn + 1) || basedOn < 1)) return Err(new InvalidWorkflowDataError('basedOn'));
    const number = (basedOn ?? 0) + 1;
    // The aggregate is total over what it is handed (a wire shape reaches it unchecked): a wrong shape is an invalid workflow, never a TypeError.
    const raws: unknown = input.transitions;
    if (!Array.isArray(raws) || raws.length === 0 || raws.length > MAX_TRANSITIONS) return Err(new InvalidWorkflowDataError('transitions'));
    const transitions: TransitionSnapshot[] = [];
    for (const raw of raws as unknown[]) {
      const transition = normalize(raw);
      if (transition.isErr()) return transition;
      transitions.push(transition.unwrap());
    }
    const pairs = transitions.map((t) => `${t.fromStatusId}>${t.toStatusId}`);
    if (!unique(pairs)) return Err(new InvalidWorkflowDataError('transitions'));
    for (const transition of transitions) {
      const [from, to] = [statuses.activeCategoryOf(transition.fromStatusId), statuses.activeCategoryOf(transition.toStatusId)];
      if (from === undefined || to === undefined) return Err(new TransitionStatusNotAvailableError());
      if (to === StatusCategory.SOLVED && !transition.validators.includes(TransitionValidator.NO_OPEN_ESCALATIONS)) {
        return Err(new SolvedTransitionRequiresValidatorError());
      }
    }
    // ADR-0035: the version knows the status a customer message reopens a ticket into (found by its role, golden rule 5), so that ticket can move on.
    const reopen = statuses.reopenStatusId();
    if (!transitions.some((t) => t.fromStatusId === reopen || t.toStatusId === reopen)) return Err(new ReopenStatusNotReferencedError());
    const workflow = new Workflow({ id: ctx.nextId(), version: 0, productId: input.productId, number, transitions, publishedAt: ctx.now });
    workflow.record(
      eventOf(
        WORKFLOW_VERSION_PUBLISHED,
        { type: 'Workflow', id: workflow.id, productId: input.productId },
        { productId: input.productId, workflowId: workflow.id, from: basedOn, to: number },
        ctx,
      ),
    );
    return Ok(workflow);
  }

  /** What `CreateProduct` stores (ADR-0020): the default flow over the seeded statuses, as version 1. A failure here is a bug in the data above, never an outcome. */
  static seedDefault(productId: string, ids: Readonly<Record<DefaultStatusKey, string>>, statuses: ActiveStatusLookup, ctx: DomainContext): Workflow {
    const transitions = DEFAULT_TRANSITIONS.map(([from, to]) => ({
      fromStatusId: ids[from],
      toStatusId: ids[to],
      validators: statuses.activeCategoryOf(ids[to]) === StatusCategory.SOLVED ? [TransitionValidator.NO_OPEN_ESCALATIONS] : [],
    }));
    const published = Workflow.publish({ productId, basedOn: null, transitions }, statuses, ctx);
    if (published.isErr()) throw new Error(`The default workflow breaks its own invariants: ${published.unwrapErr().code}`);
    return published.unwrap();
  }

  static fromSnapshot(snapshot: WorkflowSnapshot): Workflow {
    return new Workflow(copy(snapshot));
  }

  get productId(): string {
    return this.state.productId;
  }

  get number(): number {
    return this.state.number;
  }

  /** Whether any transition of this version starts or ends at the status. */
  referencesStatus(statusId: string): boolean {
    return this.state.transitions.some((t) => t.fromStatusId === statusId || t.toStatusId === statusId);
  }

  /** Whether any transition of this version starts at the status (ADR-0142 §1: a way out by an edge; a sync role is another, the catalog's). */
  hasTransitionFrom(statusId: string): boolean {
    return this.state.transitions.some((t) => t.fromStatusId === statusId);
  }

  /**
   * The edge of this version from a status to another, or `undefined` when it has none (a ticket may only make the transitions of
   * the version it runs on, ADR-0027). A copy: a published version is immutable.
   */
  transitionBetween(fromStatusId: string, toStatusId: string): TransitionSnapshot | undefined {
    const found = this.state.transitions.find((t) => t.fromStatusId === fromStatusId && t.toStatusId === toStatusId);
    return found === undefined ? undefined : copy({ ...this.state, transitions: [found] }).transitions[0];
  }

  toSnapshot(): WorkflowSnapshot {
    return { ...copy(this.state), version: this.version };
  }
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

function normalize(raw: unknown): Result<TransitionSnapshot, InvalidWorkflowDataError> {
  if (!isObject(raw)) return Err(new InvalidWorkflowDataError('transitions'));
  if (typeof raw.fromStatusId !== 'string' || typeof raw.toStatusId !== 'string') return Err(new InvalidWorkflowDataError('transitions'));
  if (!isCanonicalUuid(raw.fromStatusId) || !isCanonicalUuid(raw.toStatusId) || raw.fromStatusId === raw.toStatusId) return Err(new InvalidWorkflowDataError('transitions'));
  const conditions: unknown = raw.conditions ?? {};
  if (!isObject(conditions)) return Err(new InvalidWorkflowDataError('conditions'));
  const minimumRole = (conditions.minimumRole ?? null) as ProductRole | null;
  const assigneeOnly = conditions.assigneeOnly ?? false;
  const rawTeamIds = conditions.teamIds ?? [];
  if (!Array.isArray(rawTeamIds)) return Err(new InvalidWorkflowDataError('conditions'));
  const teamIds = [...(rawTeamIds as unknown[])] as string[];
  if (minimumRole !== null && !ROLES.includes(minimumRole)) return Err(new InvalidWorkflowDataError('conditions'));
  if (typeof assigneeOnly !== 'boolean' || !teamIds.every((id) => typeof id === 'string' && isCanonicalUuid(id)) || !unique(teamIds)) return Err(new InvalidWorkflowDataError('conditions'));
  const rawValidators: unknown = raw.validators ?? [];
  if (!Array.isArray(rawValidators)) return Err(new InvalidWorkflowDataError('validators'));
  const validators = [...(rawValidators as unknown[])] as string[];
  if (!validators.every((v) => typeof v === 'string' && VALIDATORS.includes(v)) || !unique(validators)) return Err(new InvalidWorkflowDataError('validators'));
  return Ok({ fromStatusId: raw.fromStatusId, toStatusId: raw.toStatusId, conditions: { minimumRole, assigneeOnly, teamIds }, validators: validators as TransitionValidator[] });
}

const copy = (snapshot: WorkflowSnapshot): WorkflowSnapshot => ({
  ...snapshot,
  transitions: snapshot.transitions.map((t) => ({ ...t, conditions: { ...t.conditions, teamIds: [...t.conditions.teamIds] }, validators: [...t.validators] })),
});
