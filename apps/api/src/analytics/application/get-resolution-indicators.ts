import { requireScopes } from '../../identity/application/require-scopes.js';
import { InsufficientScopeError } from '../../identity/domain/api-key.errors.js';
import type { ActorRef, Scope } from '../../shared/kernel/actor-ref.js';
import type { Clock } from '../../shared/kernel/clock.js';
import { ProductNotFoundError } from '../../shared/kernel/product-access.errors.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { MAX_SUPPORT_DAY_FACTS } from './get-support-indicators.js';
import type { ProductCalendarReader } from './ports/product-calendar.reader.js';
import type { ResolutionCatalogReader } from './ports/resolution-catalog.reader.js';
import type { ResolutionTicket, ResolutionTicketsReader } from './ports/resolution-tickets.reader.js';
import type { TicketDependencyFactStore } from './ports/ticket-dependency-fact.store.js';
import type { TicketStatusFactStore, TicketStatusMeasuredFact } from './ports/ticket-status-fact.store.js';
import { ResolutionTagNotFoundError } from './resolution-indicators.errors.js';
import { resolvedTally, secondsBeforeResolution, talliesByTopic } from './resolution-indicators.js';
import type { ResolutionSla, ResolutionTally, TopicResolutionTally } from './resolution-indicators.js';
import { SupportDayNotFinishedError, SupportDayTooLargeError } from './support-indicators.errors.js';
import { firstResolutionsBetween, localDayOf } from './support-indicators.js';

const REQUIRED_SCOPES: readonly Scope[] = ['analytics:read'];

export interface GetResolutionIndicatorsQuery {
  readonly actor: ActorRef;
  /** A calendar day, `YYYY-MM-DD`, in the time zone of the product. */
  readonly date: string;
  /** Exact names of tags of the product: only the tickets that have any of them are counted. */
  readonly tag?: readonly string[] | undefined;
  /** A product id: the tickets that opened an internal request to it are not counted. */
  readonly excludeRequestsTo?: string | undefined;
}

export type GetResolutionIndicatorsError = InsufficientScopeError | ProductNotFoundError | ResolutionTagNotFoundError | SupportDayNotFinishedError | SupportDayTooLargeError;

export interface ResolutionIndicatorsView {
  readonly productId: string;
  readonly date: string;
  readonly timeZone: string;
  readonly from: string;
  readonly to: string;
  readonly total: ResolutionTally;
  /** Each topic with its current name, or null without a topic or when it no longer exists. */
  readonly byTopic: readonly (TopicResolutionTally & { readonly name: string | null })[];
}

/** ADR-0165 §3: the stored resolution clock. A breach stays; a met clock was on time. No clock, a suspended SLA or a reopened clock that did not breach is neither. */
const slaOf = ({ resolutionClock }: ResolutionTicket): ResolutionSla => {
  if (resolutionClock === null || resolutionClock.suspended) return null;
  if (resolutionClock.breachedAt !== null) return 'BREACHED';
  return resolutionClock.metAt === null ? null : 'ON_TIME';
};

/**
 * ADR-0165: what was first resolved in one finished day in a product, by topic, for a consumer with an API key that holds `analytics:read` (ADR-0016). The
 * product is the one of the key. Counts only, never the content of a ticket: the consumer adds days and divides.
 *
 * The day, its cap and what a first resolution is are the ones of the support indicators (ADR-0164); tickets, tags and topics are asked through ports that
 * their contexts implement (ADR-0089 §1).
 */
export class GetResolutionIndicators {
  constructor(
    private readonly statuses: Pick<TicketStatusFactStore, 'streamActiveBetween'>,
    private readonly requests: Pick<TicketDependencyFactStore, 'requestedTo'>,
    private readonly tickets: ResolutionTicketsReader,
    private readonly catalog: ResolutionCatalogReader,
    private readonly calendars: ProductCalendarReader,
    private readonly clock: Clock,
    private readonly maxFacts: number = MAX_SUPPORT_DAY_FACTS,
  ) {}

  async execute({ actor, date, tag, excludeRequestsTo }: GetResolutionIndicatorsQuery): Promise<Result<ResolutionIndicatorsView, GetResolutionIndicatorsError>> {
    if (actor.type !== 'SERVICE') return Err(new InsufficientScopeError(REQUIRED_SCOPES));
    const scoped = requireScopes(actor, REQUIRED_SCOPES);
    if (scoped.isErr()) return Err(scoped.unwrapErr());
    const { productId } = actor;

    const calendar = await this.calendars.calendarOf(productId);
    if (calendar.isNone()) return Err(new ProductNotFoundError(productId));
    const { timeZone } = calendar.unwrap();
    const { from, to } = localDayOf(timeZone, date);
    if (to > this.clock.now()) return Err(new SupportDayNotFinishedError());

    const tagIds = tag === undefined ? undefined : await this.tagIdsNamed(productId, tag);
    if (tagIds === null) return Err(new ResolutionTagNotFoundError());

    const facts = await this.statusFactsOf(productId, from, to);
    if (facts === undefined) return Err(new SupportDayTooLargeError());

    const resolutions = firstResolutionsBetween(facts, productId, from, to);
    const ids = resolutions.map(({ ticketId }) => ticketId);
    const excluded = canonicalUuid(excludeRequestsTo ?? '');
    const [tickets, requested] = await Promise.all([
      this.tickets.ticketsOf(ids),
      excluded === undefined ? new Set<string>() : this.requests.requestedTo(productId, ids, excluded),
    ]);
    const factsById = new Map(facts.map((fact) => [fact.ticketId, fact]));
    const counted = resolutions.flatMap((resolution) => {
      const ticket = tickets.get(resolution.ticketId);
      if (ticket === undefined || ticket.discarded || requested.has(resolution.ticketId)) return [];
      if (tagIds !== undefined && !ticket.tagIds.some((tagId) => tagIds.has(tagId))) return [];
      const fact = factsById.get(resolution.ticketId) as TicketStatusMeasuredFact;
      return [{ topicId: ticket.topicId, sla: slaOf(ticket), secondsByCategory: secondsBeforeResolution(fact, resolution, productId) }];
    });
    const names = await this.catalog.topicNamesOf(productId);

    return Ok({
      productId,
      date,
      timeZone,
      from: from.toISOString(),
      to: to.toISOString(),
      total: resolvedTally(counted),
      byTopic: talliesByTopic(counted).map((row) => ({ ...row, name: (row.topicId === null ? undefined : names.get(row.topicId)) ?? null })),
    });
  }

  /** The ids of the tags with those exact names, or null when a name is not a tag of the product. */
  private async tagIdsNamed(productId: string, names: readonly string[]): Promise<ReadonlySet<string> | null> {
    const catalog = [...(await this.catalog.tagNamesOf(productId))];
    if (!names.every((name) => catalog.some(([, known]) => known === name))) return null;
    return new Set(catalog.filter(([, known]) => names.includes(known)).map(([tagId]) => tagId));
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
}
