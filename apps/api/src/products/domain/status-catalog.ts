import { AggregateRoot } from '../../shared/kernel/aggregate-root.js';
import type { DomainContext } from '../../shared/kernel/domain-context.js';
import { eventOf } from '../../shared/kernel/event-factory.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { isStatusCategory, StatusCategory } from '../../shared/kernel/status-category.js';
import { characterCount } from '../../shared/kernel/text.js';
import { InvalidStatusDataError, StatusArchivedError, StatusArchiveNotAllowedError, StatusNameTakenError, StatusNotFoundError } from './status.errors.js';

/**
 * The statuses the system moves tickets into by itself. Escalations move them through `INTERNAL_REVIEW` and `PENDING_COMMUNICATION`
 * (ADR-0020); a customer message on a SOLVED ticket reopens it into `REOPEN` (ADR-0035); an escalation or internal request that waits for
 * the help desk puts the ticket in `INFORMATION_REQUESTED` (ADR-0125 §4). They are found by role, never by name, and never archived while
 * they hold it. Only the seed (or the migration that brings an older catalog the role) assigns them.
 */
export const SyncRole = {
  INTERNAL_REVIEW: 'INTERNAL_REVIEW',
  PENDING_COMMUNICATION: 'PENDING_COMMUNICATION',
  REOPEN: 'REOPEN',
  INFORMATION_REQUESTED: 'INFORMATION_REQUESTED',
} as const;
export type SyncRole = (typeof SyncRole)[keyof typeof SyncRole];

export interface StatusSnapshot {
  id: string;
  /** Free text chosen by a product admin: never in events or logs. */
  name: string;
  /** Fixed for the life of the status (golden rule 5): SLA, analytics and automations read this, not the name. */
  category: StatusCategory;
  /** Archived statuses are kept (tickets and workflow versions refer to them) but take no new tickets. */
  archived: boolean;
  syncRole: SyncRole | null;
}

export interface StatusCatalogSnapshot {
  /** The product id: a product has exactly one catalog. */
  id: string;
  version: number;
  statuses: StatusSnapshot[];
  /** The `NEW` status that takes new tickets (ADR-0018, ADR-0020). Always an active status of category `NEW`. */
  defaultNewStatusId: string;
}

export interface AddStatusInput {
  readonly name: string;
  /** A `StatusCategory`; anything else is rejected. */
  readonly category: string;
}

export const STATUS_CATALOG_SEEDED = 'products.status-catalog-seeded';
export const STATUS_ADDED = 'products.status-added';
export const STATUS_RENAMED = 'products.status-renamed';
export const STATUS_ARCHIVED = 'products.status-archived';
export const DEFAULT_NEW_STATUS_CHANGED = 'products.default-new-status-changed';

/**
 * The statuses a product starts with (ADR-0020). The names are user-facing DATA, seeded in Spanish and editable by the
 * product admin: they are not UI copy and never go through i18n. The `key` is only how the default workflow refers to
 * them while it is being built.
 */
export const DEFAULT_STATUSES = [
  { key: 'NEW', name: 'Nuevo', category: StatusCategory.NEW, syncRole: null },
  { key: 'IN_PROGRESS', name: 'En progreso', category: StatusCategory.OPEN, syncRole: SyncRole.REOPEN },
  { key: 'PENDING_COMMUNICATION', name: 'Pendiente de comunicar', category: StatusCategory.OPEN, syncRole: SyncRole.PENDING_COMMUNICATION },
  { key: 'WAITING_CUSTOMER', name: 'Esperando cliente', category: StatusCategory.WAITING_CUSTOMER, syncRole: null },
  { key: 'INTERNAL_REVIEW', name: 'En revisión interna', category: StatusCategory.ON_HOLD, syncRole: SyncRole.INTERNAL_REVIEW },
  { key: 'SOLVED', name: 'Resuelto', category: StatusCategory.SOLVED, syncRole: null },
  { key: 'CLOSED', name: 'Cerrado', category: StatusCategory.CLOSED, syncRole: null },
  // ADR-0125 §4: last, where the migration also adds it to the catalogs from before it.
  { key: 'INFORMATION_REQUESTED', name: 'Información solicitada', category: StatusCategory.OPEN, syncRole: SyncRole.INFORMATION_REQUESTED },
] as const;
export type DefaultStatusKey = (typeof DEFAULT_STATUSES)[number]['key'];

const MAX_NAME = 100;
/** A name as it is kept and measured: no surrounding blanks, in one Unicode form, so 100 characters are 100 characters however the accents were typed. */
const cleanName = (name: string): string => name.trim().normalize('NFC');
/** Names are compared without regard to letter case (and in one Unicode form). */
const nameKey = (name: string): string => cleanName(name).toLowerCase();

/**
 * What a stored catalog must satisfy to be a catalog (ADR-0027). A document that does not is corruption (a bad write,
 * a manual edit), never a business outcome, so loading it throws instead of handing a use case an aggregate whose
 * invariants no longer hold. The message names the rule and nothing of the data (golden rule 7).
 */
function assertSnapshotInvariants(snapshot: StatusCatalogSnapshot): void {
  const broken = (rule: string): never => {
    throw new Error(`The status catalog snapshot breaks its invariants: ${rule}`);
  };
  const { statuses } = snapshot;
  if (statuses.length === 0) broken('no statuses');
  if (new Set(statuses.map((s) => s.id)).size !== statuses.length) broken('duplicated status id');
  if (!statuses.every((s) => isStatusCategory(s.category))) broken('category outside the fixed set');
  for (const category of Object.values(StatusCategory)) {
    if (!statuses.some((s) => s.category === category && !s.archived)) broken(`category ${category} without an active status`);
  }
  const defaultNew = statuses.find((s) => s.id === snapshot.defaultNewStatusId);
  if (defaultNew === undefined || defaultNew.archived || defaultNew.category !== StatusCategory.NEW) broken('default NEW status is not an active NEW status');
  for (const role of Object.values(SyncRole)) {
    const holders = statuses.filter((s) => s.syncRole === role);
    if (holders.length !== 1 || holders[0]?.archived === true) broken(`sync role ${role} needs exactly one active holder`);
  }
  // ADR-0035: a customer message returns a SOLVED ticket "to the OPEN category", so the status it goes to is one of that category.
  if (statuses.find((s) => s.syncRole === SyncRole.REOPEN)?.category !== StatusCategory.OPEN) broken('the reopen status is not in category OPEN');
}

/**
 * The statuses of ONE product: a single aggregate, because what makes a catalog valid spans its statuses (a category
 * never loses its last active status, exactly one default `NEW`, one holder per sync role) and a single document under
 * optimistic concurrency is what keeps two admins from each archiving "the other one". Its id is the product's: one
 * catalog per product, by construction. Statuses are never removed, only archived. Events carry ids and categories only.
 */
export class StatusCatalog extends AggregateRoot<string> {
  private constructor(private state: StatusCatalogSnapshot) {
    super(state.id, state.version);
  }

  /** What `CreateProduct` stores (ADR-0020). Cannot fail: the data above satisfies every invariant, and a test says so. */
  static seed(productId: string, ctx: DomainContext): { catalog: StatusCatalog; ids: Readonly<Record<DefaultStatusKey, string>> } {
    const ids = {} as Record<DefaultStatusKey, string>;
    const statuses = DEFAULT_STATUSES.map((seed): StatusSnapshot => {
      ids[seed.key] = ctx.nextId();
      return { id: ids[seed.key], name: seed.name, category: seed.category, archived: false, syncRole: seed.syncRole };
    });
    const catalog = new StatusCatalog({ id: productId, version: 0, statuses, defaultNewStatusId: ids.NEW });
    catalog.emit(STATUS_CATALOG_SEEDED, { count: statuses.length }, ctx);
    return { catalog, ids };
  }

  static fromSnapshot(snapshot: StatusCatalogSnapshot): StatusCatalog {
    assertSnapshotInvariants(snapshot);
    return new StatusCatalog({ ...snapshot, statuses: snapshot.statuses.map((s) => ({ ...s })) });
  }

  get productId(): string {
    return this.id;
  }

  /**
   * The category of a status of the product, archived or not; `undefined` for one that is not its own. What the rules about a ticket
   * ask: a ticket may be in a status that was archived after it got there, and its category does not change (golden rule 5).
   */
  categoryOf(statusId: string): StatusCategory | undefined {
    return this.find(statusId)?.category;
  }

  /**
   * The status a customer message reopens a SOLVED ticket into (ADR-0035): the one that holds the `REOPEN` role. Found by role, never by name
   * (golden rule 5), and there is always exactly one, active and in category OPEN: the invariants of a catalog say so.
   */
  reopenStatusId(): string {
    const holder = this.state.statuses.find((s) => s.syncRole === SyncRole.REOPEN);
    if (holder === undefined) throw new Error('The status catalog has no reopen status'); // `fromSnapshot` refuses such a catalog: a bug of ours
    return holder.id;
  }

  /**
   * The status that holds a sync role (ADR-0020, ADR-0035, ADR-0055 §5): found by role, never by name (golden rule 5). There is always exactly one holder of each
   * role, active: the invariants of a catalog say so.
   */
  syncStatusId(role: SyncRole): string {
    const holder = this.state.statuses.find((s) => s.syncRole === role);
    if (holder === undefined) throw new Error(`The status catalog has no ${role} status`); // `fromSnapshot` refuses such a catalog: a bug of ours
    return holder.id;
  }

  /**
   * The status a delivered reply puts a ticket in to wait for its customer (P18). The catalog keeps a default for NEW only and no sync role for this, so
   * the rule is by category and order, never by name (golden rule 5): the earliest ACTIVE status of category WAITING_CUSTOMER (the seeded "Esperando
   * cliente" until it is archived). There is always one: a category never loses its last active status.
   */
  waitingCustomerStatusId(): string {
    const status = this.state.statuses.find((s) => s.category === StatusCategory.WAITING_CUSTOMER && !s.archived);
    if (status === undefined) throw new Error('The status catalog has no active waiting status'); // `fromSnapshot` refuses such a catalog: a bug of ours
    return status.id;
  }

  /** The category of an ACTIVE status; `undefined` for an archived or unknown one. What a workflow asks before it points at a status. */
  activeCategoryOf(statusId: string): StatusCategory | undefined {
    const status = this.find(statusId);
    return status === undefined || status.archived ? undefined : status.category;
  }

  addStatus(input: AddStatusInput, ctx: DomainContext): Result<string, InvalidStatusDataError | StatusNameTakenError> {
    const name = cleanName(input.name);
    if (name === '' || characterCount(name) > MAX_NAME) return Err(new InvalidStatusDataError('name'));
    if (!isStatusCategory(input.category)) return Err(new InvalidStatusDataError('category'));
    if (this.nameTakenBy(name) !== undefined) return Err(new StatusNameTakenError());
    const status: StatusSnapshot = { id: ctx.nextId(), name, category: input.category, archived: false, syncRole: null };
    this.state = { ...this.state, statuses: [...this.state.statuses, status] };
    this.emit(STATUS_ADDED, { statusId: status.id, statusCategory: status.category }, ctx);
    return Ok(status.id);
  }

  /** Idempotent: the name it already has changes nothing and records nothing. A change of letter case alone is a rename. */
  renameStatus(statusId: string, newName: string, ctx: DomainContext): Result<void, StatusNotFoundError | StatusArchivedError | InvalidStatusDataError | StatusNameTakenError> {
    const status = this.find(statusId);
    if (status === undefined) return Err(new StatusNotFoundError());
    if (status.archived) return Err(new StatusArchivedError());
    const name = cleanName(newName);
    if (name === '' || characterCount(name) > MAX_NAME) return Err(new InvalidStatusDataError('name'));
    if (name === status.name) return Ok(undefined);
    const holder = this.nameTakenBy(name);
    if (holder !== undefined && holder.id !== statusId) return Err(new StatusNameTakenError());
    this.replace(statusId, { name });
    this.emit(STATUS_RENAMED, { statusId }, ctx);
    return Ok(undefined);
  }

  /** Idempotent. Refuses what would leave the product without a usable default, a sync status or a category's last status. */
  archiveStatus(statusId: string, ctx: DomainContext): Result<void, StatusNotFoundError | StatusArchiveNotAllowedError> {
    const status = this.find(statusId);
    if (status === undefined) return Err(new StatusNotFoundError());
    if (status.archived) return Ok(undefined);
    if (statusId === this.state.defaultNewStatusId) return Err(new StatusArchiveNotAllowedError('DEFAULT_NEW'));
    if (status.syncRole !== null) return Err(new StatusArchiveNotAllowedError('SYNC_ROLE'));
    const another = this.state.statuses.some((s) => s.id !== statusId && s.category === status.category && !s.archived);
    if (!another) return Err(new StatusArchiveNotAllowedError('LAST_IN_CATEGORY'));
    this.replace(statusId, { archived: true });
    this.emit(STATUS_ARCHIVED, { statusId, statusCategory: status.category }, ctx);
    return Ok(undefined);
  }

  /** Idempotent. The default is an active status of category `NEW`; the previous one stops being protected and can be archived. */
  setDefaultNewStatus(statusId: string, ctx: DomainContext): Result<void, StatusNotFoundError | StatusArchivedError | InvalidStatusDataError> {
    const status = this.find(statusId);
    if (status === undefined) return Err(new StatusNotFoundError());
    if (status.archived) return Err(new StatusArchivedError());
    if (status.category !== StatusCategory.NEW) return Err(new InvalidStatusDataError('category'));
    const from = this.state.defaultNewStatusId;
    if (from === statusId) return Ok(undefined);
    this.state = { ...this.state, defaultNewStatusId: statusId };
    this.emit(DEFAULT_NEW_STATUS_CHANGED, { from, to: statusId }, ctx);
    return Ok(undefined);
  }

  toSnapshot(): StatusCatalogSnapshot {
    return { ...this.state, version: this.version, statuses: this.state.statuses.map((s) => ({ ...s })) };
  }

  private find(statusId: string): StatusSnapshot | undefined {
    return this.state.statuses.find((s) => s.id === statusId);
  }

  private nameTakenBy(name: string): StatusSnapshot | undefined {
    const key = nameKey(name);
    return this.state.statuses.find((s) => !s.archived && nameKey(s.name) === key);
  }

  private replace(statusId: string, change: Partial<StatusSnapshot>): void {
    this.state = { ...this.state, statuses: this.state.statuses.map((s) => (s.id === statusId ? { ...s, ...change } : s)) };
  }

  private emit(type: string, payload: Record<string, unknown>, ctx: DomainContext): void {
    this.record(eventOf(type, { type: 'StatusCatalog', id: this.id, productId: this.id }, { productId: this.id, ...payload }, ctx));
  }
}
