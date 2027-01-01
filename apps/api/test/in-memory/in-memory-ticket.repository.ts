import type { TicketSplit, TicketSplitsReader } from '../../src/ticketing/application/ports/ticket-splits.reader.js';
import { Ticket } from '../../src/ticketing/domain/ticket.js';
import type { TicketSnapshot } from '../../src/ticketing/domain/ticket.js';
import type { AssignedTicketPosition, EnteredStatusQuery, ExternalTicketKey, RetentionStartedTicket, StatusEnteredTicket, TicketRepository, TicketsInStatus, WorkflowVersionPosition } from '../../src/ticketing/domain/ticket.repository.js';
import { TicketStateType } from '../../src/ticketing/domain/ticket-vocabulary.js';
import { StatusCategory } from '../../src/shared/kernel/status-category.js';
import { TicketAlreadyExistsError } from '../../src/ticketing/domain/ticketing.errors.js';
import { ConcurrencyError } from '../../src/shared/kernel/domain-error.js';
import type { DomainEvent } from '../../src/shared/kernel/domain-event.js';
import { Err, None, Ok, Some } from '../../src/shared/kernel/result.js';
import type { Option, Result } from '../../src/shared/kernel/result.js';
import { canonicalUuid } from '../../src/shared/kernel/uuid.js';
import { TenantRows } from './tenant-rows.js';

const sameKey = (row: TicketSnapshot, key: ExternalTicketKey): boolean => row.productId === key.productId && row.source === key.source && row.externalId === key.externalId;
/** The unique index of intake: (product, source, external id) of the tickets that have an external id. A ticket in triage has no product, and `null` is a value of the key. */
const sameIntakeKey = (a: TicketSnapshot, b: TicketSnapshot): boolean => a.externalId !== null && a.externalId === b.externalId && a.productId === b.productId && a.source === b.source;

const sameFollowUp = (a: TicketSnapshot, b: TicketSnapshot): boolean => a.origin?.kind === 'FOLLOW_UP' && b.origin?.kind === 'FOLLOW_UP' && a.origin.ticketId === b.origin.ticketId;
const sameSplit = (a: TicketSnapshot, b: TicketSnapshot): boolean =>
  a.origin?.kind === 'SPLIT' && b.origin?.kind === 'SPLIT' && a.origin.ticketId === b.origin.ticketId && a.origin.messageId === b.origin.messageId;

const sameMove = (a: TicketSnapshot, b: TicketSnapshot): boolean => a.origin?.kind === 'MOVE' && b.origin?.kind === 'MOVE' && a.origin.ticketId === b.origin.ticketId;

/** Same contract as the Mongo repository, including the number and the key of idempotent intake unique per tenant (ADR-0030) and the canonical spelling of ids. */
export class InMemoryTicketRepository implements TicketRepository, TicketSplitsReader {
  private readonly rows = new TenantRows<TicketSnapshot>();
  /** ADR-0091 §4: the read field `companyTagIds` of each ticket, outside the aggregate: `save` never touches it, as the Mongo store's `$set` never names it. */
  private readonly companyTags = new TenantRows<readonly string[]>();
  readonly outbox: DomainEvent[] = [];

  findById(id: string): Promise<Option<Ticket>> {
    const canonical = canonicalUuid(id);
    const row = canonical === undefined ? undefined : this.rows.get(canonical);
    return Promise.resolve(row === undefined ? None : Some(Ticket.fromSnapshot(row)));
  }

  findByIds(ids: readonly string[]): Promise<readonly Ticket[]> {
    const canonical = new Set(ids.flatMap((id) => canonicalUuid(id) ?? []));
    return Promise.resolve([...canonical].flatMap((id) => {
      const row = this.rows.get(id);
      return row === undefined ? [] : [Ticket.fromSnapshot(row)];
    }));
  }

  findByNumber(number: string): Promise<Option<Ticket>> {
    const row = [...this.rows.values()].find((r) => r.number === number);
    return Promise.resolve(row === undefined ? None : Some(Ticket.fromSnapshot(row)));
  }

  findByExternalId(key: ExternalTicketKey): Promise<Option<Ticket>> {
    const productId = canonicalUuid(key.productId);
    if (productId === undefined) return Promise.resolve(None);
    const row = [...this.rows.values()].find((r) => sameKey(r, { ...key, productId }));
    return Promise.resolve(row === undefined ? None : Some(Ticket.fromSnapshot(row)));
  }

  findFollowUpOf(ticketId: string): Promise<Option<Ticket>> {
    const id = canonicalUuid(ticketId);
    const row = id === undefined ? undefined : [...this.rows.values()].find((r) => r.origin?.kind === 'FOLLOW_UP' && r.origin.ticketId === id);
    return Promise.resolve(row === undefined ? None : Some(Ticket.fromSnapshot(row)));
  }

  findSplitOf(ticketId: string, messageId: string): Promise<Option<Ticket>> {
    const [ticket, message] = [canonicalUuid(ticketId), canonicalUuid(messageId)];
    const row = ticket === undefined || message === undefined ? undefined : [...this.rows.values()].find((r) => r.origin?.kind === 'SPLIT' && r.origin.ticketId === ticket && r.origin.messageId === message);
    return Promise.resolve(row === undefined ? None : Some(Ticket.fromSnapshot(row)));
  }

  splitsOf(ticketId: string): Promise<readonly TicketSplit[]> {
    const ticket = canonicalUuid(ticketId);
    if (ticket === undefined) return Promise.resolve([]);
    return Promise.resolve([...this.rows.values()].flatMap((r) => (r.origin?.kind === 'SPLIT' && r.origin.ticketId === ticket ? [{ ticketId: r.id, messageId: r.origin.messageId }] : [])));
  }

  findIdsWithSlaRunningSince(productId: string, before: Date, limit: number, afterId?: string): Promise<readonly string[]> {
    const id = canonicalUuid(productId);
    const runningBefore = (clock: { readonly state: string; readonly since: Date } | null): boolean => clock !== null && clock.state === 'RUNNING' && clock.since < before;
    const ids = [...this.rows.values()].filter((r) => r.productId === id && r.sla !== null && (runningBefore(r.sla.firstResponse) || runningBefore(r.sla.resolution))).map((r) => r.id);
    return Promise.resolve(ids.filter((rowId) => afterId === undefined || rowId > afterId).sort().slice(0, limit));
  }

  findPositionsBelowWorkflowVersion(productId: string, version: number, limit: number, after?: WorkflowVersionPosition): Promise<readonly WorkflowVersionPosition[]> {
    const afterId = after === undefined ? undefined : canonicalUuid(after.id);
    if (after !== undefined && afterId === undefined) return Promise.resolve([]);
    const positions = this.belowWorkflowVersion(productId, version).sort((a, b) => a.workflowVersion - b.workflowVersion || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    const next = after === undefined || afterId === undefined ? positions : positions.filter((p) => p.workflowVersion > after.workflowVersion || (p.workflowVersion === after.workflowVersion && p.id > afterId));
    return Promise.resolve(next.slice(0, limit));
  }

  countBelowWorkflowVersionByStatus(productId: string, version: number): Promise<readonly TicketsInStatus[]> {
    const counts = new Map<string, number>();
    for (const row of this.rows.values()) {
      if (row.productId !== canonicalUuid(productId) || row.state.type !== TicketStateType.PRODUCT || row.state.statusCategory === StatusCategory.CLOSED || row.state.workflowVersion >= version || row.erasedAt instanceof Date) continue;
      counts.set(row.state.statusId, (counts.get(row.state.statusId) ?? 0) + 1);
    }
    return Promise.resolve([...counts].map(([statusId, count]) => ({ statusId, count })));
  }

  private belowWorkflowVersion(productId: string, version: number): WorkflowVersionPosition[] {
    const product = canonicalUuid(productId);
    return this.rows.values().flatMap((row) =>
      row.productId === product && row.state.type === TicketStateType.PRODUCT && row.state.statusCategory !== StatusCategory.CLOSED && row.state.workflowVersion < version && !(row.erasedAt instanceof Date) ? [{ id: row.id, workflowVersion: row.state.workflowVersion }] : [],
    );
  }

  findIdsWithSlaSwitchPending(productId: string, enabled: boolean, limit: number, afterId?: string): Promise<readonly string[]> {
    const id = canonicalUuid(productId);
    const ids = [...this.rows.values()].filter((r) => r.productId === id && r.sla !== null && r.sla.suspended === enabled).map((r) => r.id);
    return Promise.resolve(ids.filter((rowId) => afterId === undefined || rowId > afterId).sort().slice(0, limit));
  }

  findIdsWithFirstResponseSwitchPending(productId: string, measured: boolean, limit: number, afterId?: string): Promise<readonly string[]> {
    const id = canonicalUuid(productId);
    const ids = [...this.rows.values()].filter((r) => r.productId === id && r.sla !== null && r.sla.firstResponse !== null && r.sla.firstResponseSuspended === measured).map((r) => r.id);
    return Promise.resolve(ids.filter((rowId) => afterId === undefined || rowId > afterId).sort().slice(0, limit));
  }

  findIdsWithHoldPauseSwitchPending(productId: string, pauseOnHold: boolean, limit: number, afterId?: string): Promise<readonly string[]> {
    const id = canonicalUuid(productId);
    const pending = (r: TicketSnapshot): boolean => {
      const sla = r.sla;
      if (sla === null || r.state.type !== 'PRODUCT' || r.state.statusCategory === 'SOLVED' || r.state.statusCategory === 'CLOSED') return false;
      if (pauseOnHold) return sla.pauseOnHoldFollowed !== true;
      const paused = sla.firstResponse?.state === 'PAUSED' || sla.resolution.state === 'PAUSED';
      return sla.pauseOnHoldFollowed === true || (r.state.statusCategory === 'ON_HOLD' && !sla.pausedForCustomerReply && paused);
    };
    const ids = [...this.rows.values()].filter((r) => r.productId === id && pending(r)).map((r) => r.id);
    return Promise.resolve(ids.filter((rowId) => afterId === undefined || rowId > afterId).sort().slice(0, limit));
  }

  findIdsOfContactWithoutCompany(contactId: string, limit: number, afterId?: string): Promise<readonly string[]> {
    const id = canonicalUuid(contactId);
    const after = afterId === undefined ? undefined : canonicalUuid(afterId);
    if (id === undefined || (afterId !== undefined && after === undefined)) return Promise.resolve([]);
    const open = (r: TicketSnapshot): boolean => r.state.type === 'PENDING_TRIAGE' || (r.state.type === 'PRODUCT' && r.state.statusCategory !== 'CLOSED');
    const ids = [...this.rows.values()].filter((r) => r.contactId === id && r.contact.companyId === null && open(r)).map((r) => r.id);
    return Promise.resolve(ids.filter((rowId) => after === undefined || rowId > after).sort().slice(0, limit));
  }

  findPositionsAssignedTo(agentId: string, limit: number, after?: AssignedTicketPosition): Promise<readonly AssignedTicketPosition[]> {
    const id = canonicalUuid(agentId);
    const afterId = after === undefined ? undefined : canonicalUuid(after.id);
    const cursor = after === undefined ? undefined : afterId === undefined ? null : { id: afterId, createdAt: after.createdAt }; // null: not an id of ours
    if (id === undefined || cursor === null) return Promise.resolve([]);
    const newerFirst = (a: AssignedTicketPosition, b: AssignedTicketPosition): number => b.createdAt.getTime() - a.createdAt.getTime() || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0);
    const positions = [...this.rows.values()]
      .filter((r) => r.assigneeId === id && r.state.type === 'PRODUCT' && r.state.statusCategory !== 'CLOSED')
      .map((r) => ({ id: r.id, createdAt: new Date(r.createdAt) }))
      .filter((p) => cursor === undefined || newerFirst(cursor, p) < 0)
      .sort(newerFirst);
    return Promise.resolve(positions.slice(0, limit));
  }

  findFrozenIds(): Promise<readonly string[]> {
    return Promise.resolve([...this.rows.values()].flatMap(({ id, frozenAt }) => (frozenAt instanceof Date ? [id] : [])));
  }

  findRetentionStartedBefore(before: Date, limit: number, after?: RetentionStartedTicket): Promise<readonly RetentionStartedTicket[]> {
    const afterId = after === undefined ? undefined : canonicalUuid(after.id);
    if (after !== undefined && afterId === undefined) return Promise.resolve([]); // not an id of ours
    const oldestFirst = (a: RetentionStartedTicket, b: RetentionStartedTicket): number => a.retentionStartsAt.getTime() - b.retentionStartsAt.getTime() || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    const cursor = after === undefined || afterId === undefined ? undefined : { id: afterId, retentionStartsAt: after.retentionStartsAt };
    const started = [...this.rows.values()]
      .flatMap((r) => (r.retentionStartsAt !== null && !(r.frozenAt instanceof Date) && r.retentionStartsAt.getTime() < before.getTime() ? [{ id: r.id, retentionStartsAt: new Date(r.retentionStartsAt) }] : []))
      .filter((t) => cursor === undefined || oldestFirst(cursor, t) < 0)
      .sort(oldestFirst);
    return Promise.resolve(started.slice(0, limit));
  }

  findEnteredStatusBefore(query: EnteredStatusQuery, limit: number, after?: StatusEnteredTicket): Promise<readonly StatusEnteredTicket[]> {
    const productId = canonicalUuid(query.productId);
    const afterId = after === undefined ? undefined : canonicalUuid(after.id);
    if (productId === undefined || (after !== undefined && afterId === undefined) || query.statusCategory === StatusCategory.CLOSED) return Promise.resolve([]);
    const oldestFirst = (a: StatusEnteredTicket, b: StatusEnteredTicket): number => a.statusChangedAt.getTime() - b.statusChangedAt.getTime() || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    const cursor = after === undefined || afterId === undefined ? undefined : { id: afterId, statusChangedAt: after.statusChangedAt };
    const entered = [...this.rows.values()]
      .flatMap((r) => {
        const { state } = r;
        if (r.productId !== productId || state.type !== TicketStateType.PRODUCT || state.statusCategory === StatusCategory.CLOSED || r.erasedAt instanceof Date || r.frozenAt instanceof Date) return [];
        if ((query.statusCategory !== null && state.statusCategory !== query.statusCategory) || (query.statusId !== null && state.statusId !== query.statusId)) return [];
        return r.statusChangedAt.getTime() < query.enteredBefore.getTime() ? [{ id: r.id, statusChangedAt: new Date(r.statusChangedAt) }] : [];
      })
      .filter((t) => cursor === undefined || oldestFirst(cursor, t) < 0)
      .sort(oldestFirst);
    return Promise.resolve(entered.slice(0, limit));
  }

  save(ticket: Ticket): Promise<Result<void, ConcurrencyError | TicketAlreadyExistsError>> {
    const snapshot = ticket.toSnapshot();
    if ((this.rows.get(snapshot.id)?.version ?? 0) !== snapshot.version) return Promise.resolve(Err(new ConcurrencyError('Ticket', snapshot.id)));
    const others = [...this.rows.values()].filter((r) => r.id !== snapshot.id);
    if (others.some((r) => sameIntakeKey(r, snapshot))) return Promise.resolve(Err(new TicketAlreadyExistsError('EXTERNAL_ID')));
    // The unique keys of a follow-up (one per ticket) and of a split (one per message of a ticket), as the partial indexes of the Mongo store say.
    if (others.some((r) => sameFollowUp(r, snapshot))) return Promise.resolve(Err(new TicketAlreadyExistsError('FOLLOW_UP')));
    if (others.some((r) => sameSplit(r, snapshot))) return Promise.resolve(Err(new TicketAlreadyExistsError('SPLIT')));
    if (others.some((r) => sameMove(r, snapshot))) return Promise.resolve(Err(new TicketAlreadyExistsError('MOVE')));
    // A fault is a rejected promise, as a driver's error is, never an exception thrown before there is a promise.
    if (others.some((r) => r.number === snapshot.number)) return Promise.reject(new Error('E11000 duplicate key: ticket number'));
    this.rows.set(snapshot.id, { ...snapshot, version: snapshot.version + 1 });
    this.outbox.push(...ticket.pullEvents());
    return Promise.resolve(Ok(undefined));
  }

  /** Copies of every ticket stored in the tenant of the context, for the in-memory list reader. */
  snapshots(): TicketSnapshot[] {
    return [...this.rows.values()].map((row) => Ticket.fromSnapshot(row).toSnapshot());
  }

  /** How many tickets the tenant of the context has: what a request that was refused must not change. */
  get size(): number {
    return this.rows.values().length;
  }

  /** What the ticketing context answers products' "does this team own tickets?" (the in-memory twin of the Mongo reader). */
  ownerTeamIds(): ReadonlySet<string> {
    return new Set([...this.rows.values()].flatMap((r) => (r.ownerTeamId === null ? [] : [r.ownerTeamId])));
  }

  /** ADR-0091 §4: the read field of a ticket, as `RefreshTicketCompanyTags` keeps it; empty for a ticket it never wrote. */
  companyTagIdsOf(ticketId: string): readonly string[] {
    return [...(this.companyTags.get(ticketId) ?? [])];
  }

  /** Writes the read field of a ticket (its keeper's write, or a test's). */
  setCompanyTagIds(ticketId: string, tagIds: readonly string[]): void {
    this.companyTags.set(ticketId, [...tagIds]);
  }

  clear(): void {
    this.rows.clear();
    this.companyTags.clear();
    this.outbox.length = 0;
  }
}
