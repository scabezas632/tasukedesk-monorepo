import type { ProductRole } from '../../shared/kernel/actor-ref.js';
import { AggregateRoot } from '../../shared/kernel/aggregate-root.js';
import type { DomainContext } from '../../shared/kernel/domain-context.js';
import { eventOf } from '../../shared/kernel/event-factory.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { characterCount } from '../../shared/kernel/text.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { cardOf, inReadingOrder, overlap } from './report-card.js';
import type { ReportCard, ReportCardInput, ReportScope } from './report-card.js';
import { InvalidReportCardError, InvalidReportDashboardError } from './report-dashboard.errors.js';
import type { ReportDashboardField, ReportDashboardFieldReason } from './report-dashboard.errors.js';

export const MAX_REPORT_DASHBOARDS = 20;
export const MAX_REPORT_DASHBOARD_NAME = 80;
export const MAX_REPORT_DASHBOARD_CARDS = 12;
export const DEFAULT_REPORT_PERIOD_DAYS = 30;
export const MAX_REPORT_PERIOD_DAYS = 366;

export const REPORT_DASHBOARD_CREATED = 'analytics.report-dashboard-created';
export const REPORT_DASHBOARD_UPDATED = 'analytics.report-dashboard-updated';
export const REPORT_DASHBOARD_DELETED = 'analytics.report-dashboard-deleted';

/** A card as it is written: with its id when the dashboard already has it, without one when it is new. */
export interface ReportDashboardCardInput extends ReportCardInput {
  readonly id?: string | undefined;
}

export interface ReportDashboardContent {
  readonly name: string;
  /** The period it opens with: the last days, today included. Whoever reads it may look at another one without changing the dashboard. */
  readonly periodDays: number;
  /** The least role of the product that sees it. Who may choose which one is the policy's rule (ADR-0192 §4). */
  readonly minimumRole: ProductRole;
  /** Stored in the order they are read, which is the one of their places. */
  readonly cards: readonly ReportDashboardCardInput[];
}

export interface ReportDashboardSnapshot extends ReportDashboardContent {
  readonly id: string;
  readonly version: number;
  readonly productId: string;
  readonly cards: readonly ReportCard[];
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export type ReportDashboardProblem = InvalidReportDashboardError | InvalidReportCardError;
/** The content as it is stored, whatever the dashboard is of. */
export type StoredReportContent = Pick<ReportDashboardSnapshot, 'name' | 'periodDays' | 'minimumRole' | 'cards'>;

const refuse = (field: ReportDashboardField, reason: ReportDashboardFieldReason): Result<never, InvalidReportDashboardError> => Err(new InvalidReportDashboardError(field, reason));

/** The whole content as it is stored. `known`: the ids of the cards the dashboard has, which an edit may name to keep them. */
export function contentOf(content: ReportDashboardContent, known: ReadonlySet<string>, ctx: DomainContext, scope: ReportScope = 'PRODUCT'): Result<StoredReportContent, ReportDashboardProblem> {
  const name = content.name.trim().normalize('NFC');
  if (name === '') return refuse('name', 'REQUIRED');
  if (characterCount(name) > MAX_REPORT_DASHBOARD_NAME) return refuse('name', 'TOO_LONG');
  const { periodDays, minimumRole } = content;
  if (!Number.isInteger(periodDays) || periodDays < 1 || periodDays > MAX_REPORT_PERIOD_DAYS) return refuse('periodDays', 'INVALID');
  if (content.cards.length > MAX_REPORT_DASHBOARD_CARDS) return refuse('cards', 'TOO_MANY');

  const cards: ReportCard[] = [];
  for (const [position, input] of content.cards.entries()) {
    const id = input.id === undefined ? ctx.nextId() : canonicalUuid(input.id);
    if (id === undefined || (input.id !== undefined && !known.has(id))) return refuse('cards', 'INVALID');
    if (cards.some((card) => card.id === id)) return refuse('cards', 'REPEATED');
    const card = cardOf(id, input, scope);
    if (card.isErr()) {
      const { field, reason } = card.unwrapErr();
      return Err(new InvalidReportCardError(field, reason, position));
    }
    const made = card.unwrap();
    if (cards.some((other) => overlap(other.place, made.place))) return Err(new InvalidReportCardError('place', 'OVERLAPS', position));
    cards.push(made);
  }
  return Ok({ name, periodDays, minimumRole, cards: inReadingOrder(cards) });
}

/** ADR-0192 §1: a page of charts of one product. It holds definitions alone, never a result (§5). */
export class ReportDashboard extends AggregateRoot<string> {
  private deleted = false;

  private constructor(private state: ReportDashboardSnapshot) {
    super(state.id, state.version);
  }

  static create(productId: string, content: ReportDashboardContent, ctx: DomainContext): Result<ReportDashboard, ReportDashboardProblem> {
    const parsed = contentOf(content, new Set(), ctx);
    if (parsed.isErr()) return Err(parsed.unwrapErr());
    const dashboard = new ReportDashboard({ id: ctx.nextId(), version: 0, productId, ...parsed.unwrap(), createdAt: ctx.now, updatedAt: ctx.now });
    dashboard.emit(REPORT_DASHBOARD_CREATED, ctx);
    return Ok(dashboard);
  }

  static fromSnapshot(snapshot: ReportDashboardSnapshot): ReportDashboard {
    return new ReportDashboard({ ...snapshot, cards: [...snapshot.cards] });
  }

  get productId(): string {
    return this.state.productId;
  }

  get minimumRole(): ProductRole {
    return this.state.minimumRole;
  }

  get cards(): readonly ReportCard[] {
    return this.state.cards;
  }

  /** Set by `delete`: the repository removes the record (and writes its event) instead of saving it. */
  get isDeleted(): boolean {
    return this.deleted;
  }

  /** Replaces the whole content: a card it no longer names is gone. Changes and records nothing when the content is the same. */
  update(content: ReportDashboardContent, ctx: DomainContext): Result<void, ReportDashboardProblem> {
    const parsed = contentOf(content, new Set(this.state.cards.map(({ id }) => id)), ctx);
    if (parsed.isErr()) return Err(parsed.unwrapErr());
    const next = parsed.unwrap();
    const { name, periodDays, minimumRole, cards } = this.state;
    if (JSON.stringify(next) === JSON.stringify({ name, periodDays, minimumRole, cards })) return Ok(undefined);
    this.state = { ...this.state, ...next, updatedAt: ctx.now };
    this.emit(REPORT_DASHBOARD_UPDATED, ctx);
    return Ok(undefined);
  }

  /** Definitive. Idempotent. */
  delete(ctx: DomainContext): void {
    if (this.deleted) return;
    this.deleted = true;
    this.emit(REPORT_DASHBOARD_DELETED, ctx);
  }

  toSnapshot(): ReportDashboardSnapshot {
    return { ...this.state, version: this.version, cards: [...this.state.cards] };
  }

  private emit(type: string, ctx: DomainContext): void {
    const { productId, minimumRole } = this.state;
    this.record(eventOf(type, { type: 'ReportDashboard', id: this.id, productId }, { reportDashboardId: this.id, productId, minimumRole }, ctx));
  }
}
