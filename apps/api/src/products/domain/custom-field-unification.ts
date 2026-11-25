import { AggregateRoot } from '../../shared/kernel/aggregate-root.js';
import type { DomainContext } from '../../shared/kernel/domain-context.js';
import { eventOf } from '../../shared/kernel/event-factory.js';

/** ADR-0120 §5 «Unificar»: a unification runs until its background task finished, then stays as the record of what it rewrote. */
export const CustomFieldUnificationStatus = { RUNNING: 'RUNNING', COMPLETED: 'COMPLETED' } as const;
export type CustomFieldUnificationStatus = (typeof CustomFieldUnificationStatus)[keyof typeof CustomFieldUnificationStatus];

/**
 * Where the task is: rewriting the tickets in batches (`TICKETS`), the catalog, topic rules and automations switched to the organization field and a last pass over
 * the tickets written meanwhile (`FINAL_PASS`), or done (`DONE`, exactly when `COMPLETED`).
 */
export const CustomFieldUnificationStep = { TICKETS: 'TICKETS', FINAL_PASS: 'FINAL_PASS', DONE: 'DONE' } as const;
export type CustomFieldUnificationStep = (typeof CustomFieldUnificationStep)[keyof typeof CustomFieldUnificationStep];

/** How many documents of each kind were rewritten to the organization field: counts only, never which (ADR-0017, ADR-0120 §6). */
export interface CustomFieldUnificationCounts {
  tickets: number;
  topicRules: number;
  conditions: number;
  automationRules: number;
}

export interface CustomFieldUnificationSnapshot {
  id: string;
  version: number;
  productId: string;
  /** The product's own field, archived with `mergedInto` once done. */
  localFieldId: string;
  /** The organization field it goes into, and that field's key. */
  organizationFieldId: string;
  key: string;
  status: CustomFieldUnificationStatus;
  step: CustomFieldUnificationStep;
  /** How many tickets held a value of the field when it was asked: what the organization admin was shown. */
  ticketsAtStart: number;
  rewritten: CustomFieldUnificationCounts;
  startedAt: Date;
  completedAt: Date | null;
}

export interface StartCustomFieldUnificationInput {
  readonly productId: string;
  readonly localFieldId: string;
  readonly organizationFieldId: string;
  readonly key: string;
  readonly tickets: number;
}

export const CUSTOM_FIELD_UNIFICATION_STARTED = 'products.organization-custom-field-unification-started';
export const CUSTOM_FIELD_UNIFICATION_COMPLETED = 'products.organization-custom-field-unification-completed';

const isCount = (n: number): boolean => Number.isInteger(n) && n >= 0;

function assertInvariants(s: CustomFieldUnificationSnapshot): void {
  const broken = (rule: string): never => {
    throw new Error(`The custom field unification snapshot breaks its invariants: ${rule}`);
  };
  if (!Object.values(CustomFieldUnificationStatus).includes(s.status) || !Object.values(CustomFieldUnificationStep).includes(s.step)) broken('a status or step outside the fixed set');
  if ((s.status === CustomFieldUnificationStatus.COMPLETED) !== (s.step === CustomFieldUnificationStep.DONE)) broken('a step that does not match the status');
  if ((s.status === CustomFieldUnificationStatus.COMPLETED) !== (s.completedAt !== null)) broken('a completion time that does not match the status');
  if (!isCount(s.ticketsAtStart) || !Object.values(s.rewritten).every(isCount)) broken('a count that is not a whole number');
}

/**
 * ADR-0120 §5 «Unificar»: the record of one product field being unified into an organization field, and the progress of its background task (scheduled task
 * `products.unify-custom-field`). Its own aggregate (not part of either catalog) so the task can count each batch in the batch's own transaction without
 * contending with admins editing the catalogs. Events at the start and at the end only, with ids, the key and counts (§6).
 */
export class CustomFieldUnification extends AggregateRoot<string> {
  private constructor(private state: CustomFieldUnificationSnapshot) {
    super(state.id, state.version);
  }

  static start(input: StartCustomFieldUnificationInput, ctx: DomainContext): CustomFieldUnification {
    const unification = new CustomFieldUnification({
      id: ctx.nextId(),
      version: 0,
      productId: input.productId,
      localFieldId: input.localFieldId,
      organizationFieldId: input.organizationFieldId,
      key: input.key,
      status: CustomFieldUnificationStatus.RUNNING,
      step: CustomFieldUnificationStep.TICKETS,
      ticketsAtStart: input.tickets,
      rewritten: { tickets: 0, topicRules: 0, conditions: 0, automationRules: 0 },
      startedAt: ctx.now,
      completedAt: null,
    });
    assertInvariants(unification.state);
    unification.emit(CUSTOM_FIELD_UNIFICATION_STARTED, { tickets: input.tickets }, ctx);
    return unification;
  }

  static fromSnapshot(snapshot: CustomFieldUnificationSnapshot): CustomFieldUnification {
    assertInvariants(snapshot);
    return new CustomFieldUnification({ ...snapshot, rewritten: { ...snapshot.rewritten } });
  }

  get productId(): string {
    return this.state.productId;
  }

  get localFieldId(): string {
    return this.state.localFieldId;
  }

  get organizationFieldId(): string {
    return this.state.organizationFieldId;
  }

  get key(): string {
    return this.state.key;
  }

  get step(): CustomFieldUnificationStep {
    return this.state.step;
  }

  get running(): boolean {
    return this.state.status === CustomFieldUnificationStatus.RUNNING;
  }

  /** A batch of the task rewrote `count` tickets, in the batch's own transaction: the count is exact even when the task stops and resumes. Records nothing. */
  recordTickets(count: number): void {
    if (!isCount(count)) throw new RangeError('A count of tickets is a whole number, 0 or more');
    this.state = { ...this.state, rewritten: { ...this.state.rewritten, tickets: this.state.rewritten.tickets + count } };
  }

  /** The catalog, the topic rules and the automation rules now name the organization field: the last pass over the tickets follows. Idempotent. */
  recordSwitch(counts: Omit<CustomFieldUnificationCounts, 'tickets'>): void {
    if (![counts.topicRules, counts.conditions, counts.automationRules].every(isCount)) throw new RangeError('A count of the switch is a whole number, 0 or more');
    if (this.state.step !== CustomFieldUnificationStep.TICKETS) return;
    this.state = { ...this.state, step: CustomFieldUnificationStep.FINAL_PASS, rewritten: { ...this.state.rewritten, ...counts } };
  }

  /** No ticket holds the field any more: the unification is done, recorded once with every count. Idempotent. A completion before the switch is a bug. */
  complete(ctx: DomainContext): void {
    if (this.state.status === CustomFieldUnificationStatus.COMPLETED) return;
    if (this.state.step !== CustomFieldUnificationStep.FINAL_PASS) throw new Error('A unification completes only after the switch to the organization field');
    this.state = { ...this.state, status: CustomFieldUnificationStatus.COMPLETED, step: CustomFieldUnificationStep.DONE, completedAt: ctx.now };
    this.emit(CUSTOM_FIELD_UNIFICATION_COMPLETED, { ...this.state.rewritten }, ctx);
  }

  toSnapshot(): CustomFieldUnificationSnapshot {
    return { ...this.state, version: this.version, rewritten: { ...this.state.rewritten } };
  }

  private emit(type: string, facts: Record<string, number>, ctx: DomainContext): void {
    const { productId, localFieldId, organizationFieldId, key } = this.state;
    this.record(eventOf(type, { type: 'CustomFieldUnification', id: this.id, productId }, { unificationId: this.id, productId, localFieldId, fieldId: organizationFieldId, key, ...facts }, ctx));
  }
}
