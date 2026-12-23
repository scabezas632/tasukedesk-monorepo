import { requireScopes } from '../../identity/application/require-scopes.js';
import { InsufficientScopeError } from '../../identity/domain/api-key.errors.js';
import type { ActorRef, Scope } from '../../shared/kernel/actor-ref.js';
import type { Clock } from '../../shared/kernel/clock.js';
import { ProductNotFoundError } from '../../shared/kernel/product-access.errors.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { MS_PER_DAY } from '../../shared/kernel/zoned-time.js';
import type { CsatSurveyFactStore } from './ports/csat-survey-fact.store.js';
import type { ProductCalendarReader } from './ports/product-calendar.reader.js';
import type { ProductNameReader } from './ports/product-name.reader.js';
import type { SupportEscalationsReader } from './ports/support-escalations.reader.js';
import type { SupportTicketCountsReader } from './ports/support-ticket-counts.reader.js';
import type { TicketDependencyFactStore } from './ports/ticket-dependency-fact.store.js';
import type { TicketStatusFactStore, TicketStatusMeasuredFact } from './ports/ticket-status-fact.store.js';
import { computeSatisfactionSurveyMetrics } from './satisfaction-survey-metrics.js';
import { SupportDayNotFinishedError, SupportDayTooLargeError } from './support-indicators.errors.js';
import { firstResolutionsBetween, internalRequestsOfDay, localDayOf, openTicketsAt, resolutionTally } from './support-indicators.js';
import type { InternalRequestCounts, InternalRequestCountsByProduct, ResolutionTally, TicketResolution } from './support-indicators.js';

const REQUIRED_SCOPES: readonly Scope[] = ['analytics:read'];

/**
 * The most tickets of the status projection one day reads: the ones open or not closed yet, and the ones closed that day. Above it the day is refused, never
 * counted in part. The arithmetic is wall-clock, so the cost is the read: `mongo-ticket-status-fact.store.report.mongo.spec.ts` measured 20 000 documents in well
 * under a second.
 */
export const MAX_SUPPORT_DAY_FACTS = 20_000;

export interface GetSupportIndicatorsQuery {
  readonly actor: ActorRef;
  /** A calendar day, `YYYY-MM-DD`, in the time zone of the product. */
  readonly date: string;
  /** The target of the resolutions, in calendar hours. */
  readonly targetHours: number;
  /** The age, in days of 24 hours, a ticket of the backlog passes to be counted apart. */
  readonly olderThanDays: number;
}

export type GetSupportIndicatorsError = InsufficientScopeError | ProductNotFoundError | SupportDayNotFinishedError | SupportDayTooLargeError;

export interface SupportIndicatorsView {
  readonly productId: string;
  readonly date: string;
  readonly timeZone: string;
  readonly from: string;
  readonly to: string;
  readonly targetHours: number;
  readonly olderThanDays: number;
  readonly createdCount: number;
  readonly backlog: { readonly openCount: number; readonly olderCount: number };
  readonly satisfaction: { readonly sentCount: number; readonly respondedCount: number; readonly positiveCount: number };
  /** N1: what the help desk resolved alone. */
  readonly helpDesk: ResolutionTally;
  /** N2: what a specialist team resolved. */
  readonly escalations: ResolutionTally;
  /** Each destination product with its current name, or null when it no longer exists. */
  readonly internalRequests: InternalRequestCounts & { readonly byProduct: readonly (InternalRequestCountsByProduct & { readonly name: string | null })[] };
}

/**
 * ADR-0164: the support counts of a product in one finished day, for a consumer with an API key that holds `analytics:read` (ADR-0016). The product is the one of
 * the key, so a key never asks for another. Counts only, never a percentage nor the content of a ticket: the consumer adds days and divides.
 *
 * What `analytics` projects is read from its own facts; the tickets and the escalations are asked through ports that their contexts implement (ADR-0089 §1).
 */
export class GetSupportIndicators {
  constructor(
    private readonly statuses: Pick<TicketStatusFactStore, 'streamActiveBetween'>,
    private readonly requests: Pick<TicketDependencyFactStore, 'listWaitingBetween' | 'firstOpenedAtOf'>,
    private readonly surveys: Pick<CsatSurveyFactStore, 'listSentBetween'>,
    private readonly tickets: SupportTicketCountsReader,
    private readonly escalations: SupportEscalationsReader,
    private readonly calendars: ProductCalendarReader,
    private readonly names: ProductNameReader,
    private readonly clock: Clock,
    private readonly maxFacts: number = MAX_SUPPORT_DAY_FACTS,
  ) {}

  async execute({ actor, date, targetHours, olderThanDays }: GetSupportIndicatorsQuery): Promise<Result<SupportIndicatorsView, GetSupportIndicatorsError>> {
    if (actor.type !== 'SERVICE') return Err(new InsufficientScopeError(REQUIRED_SCOPES));
    const scoped = requireScopes(actor, REQUIRED_SCOPES);
    if (scoped.isErr()) return Err(scoped.unwrapErr());
    const { productId } = actor;

    const calendar = await this.calendars.calendarOf(productId);
    if (calendar.isNone()) return Err(new ProductNotFoundError(productId));
    const { timeZone } = calendar.unwrap();
    const { from, to } = localDayOf(timeZone, date);
    const now = this.clock.now();
    if (to > now) return Err(new SupportDayNotFinishedError());

    const facts = await this.statusFactsOf(productId, from, to);
    if (facts === undefined) return Err(new SupportDayTooLargeError());

    const olderThan = new Date(to.getTime() - olderThanDays * MS_PER_DAY);
    const [createdCount, imported, surveys, helpDesk, escalations, requests] = await Promise.all([
      this.tickets.createdBetween(productId, from, to),
      this.tickets.importedOpenAt(productId, to, olderThan),
      this.surveys.listSentBetween(productId, from, to),
      this.resolvedAlone(productId, firstResolutionsBetween(facts, productId, from, to)),
      this.escalations.resolvedBetween(productId, from, to),
      this.requests.listWaitingBetween(productId, from, to),
    ]);
    const open = openTicketsAt(facts, productId, to, olderThan, now);
    const { sentCount, respondedCount, positiveCount } = computeSatisfactionSurveyMetrics(surveys, productId, from, to);
    const internal = internalRequestsOfDay(requests, productId, from, to, now, targetHours);
    const names = await this.names.namesOf(internal.byProduct.map((row) => row.productId));

    return Ok({
      productId,
      date,
      timeZone,
      from: from.toISOString(),
      to: to.toISOString(),
      targetHours,
      olderThanDays,
      createdCount,
      backlog: { openCount: open.openCount + imported.openCount, olderCount: open.olderCount + imported.olderCount },
      satisfaction: { sentCount, respondedCount, positiveCount },
      helpDesk: resolutionTally(helpDesk, targetHours),
      escalations: resolutionTally(escalations.map(({ openedAt, resolvedAt }) => ({ startedAt: openedAt, resolvedAt })), targetHours),
      internalRequests: { ...internal, byProduct: internal.byProduct.map((row) => ({ ...row, name: names.get(row.productId) ?? null })) },
    });
  }

  /** The status facts of the day, or undefined when there are more than the cap: one beyond it tells, without reading them all. */
  private async statusFactsOf(productId: string, from: Date, to: Date): Promise<readonly TicketStatusMeasuredFact[] | undefined> {
    const facts: TicketStatusMeasuredFact[] = [];
    for await (const fact of this.statuses.streamActiveBetween(productId, from, to, this.maxFacts + 1)) {
      facts.push(fact);
      if (facts.length > this.maxFacts) return undefined;
    }
    return facts;
  }

  /** N1: without the tickets that had an escalation or an internal request before they were resolved. What came after does not change the day. */
  private async resolvedAlone(productId: string, resolutions: readonly TicketResolution[]): Promise<readonly TicketResolution[]> {
    const [escalated, requested] = await Promise.all([
      this.escalations.escalatedBefore(resolutions),
      this.requests.firstOpenedAtOf(
        productId,
        resolutions.map(({ ticketId }) => ticketId),
      ),
    ]);
    return resolutions.filter(({ ticketId, resolvedAt }) => !escalated.has(ticketId) && (requested.get(ticketId) ?? resolvedAt) >= resolvedAt);
  }
}
