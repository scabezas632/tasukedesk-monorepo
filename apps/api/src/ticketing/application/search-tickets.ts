import type { AppLogger } from '../../shared/application/app-logger.js';
import { counter, GaugeReadTimeoutError, histogram } from '../../shared/application/metrics.js';
import type { Metrics, TimeLimit } from '../../shared/application/metrics.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { Clock } from '../../shared/kernel/clock.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { InvalidSearchTextError, InvalidTicketQueryError } from '../domain/ticketing.errors.js';
import type { CustomFieldFilterNeedsProductError, TicketListNotAllowedError } from '../domain/ticketing.errors.js';
import { engineOf } from './get-ticket-search-engine.js';
import type { TicketListItem } from './list-tickets.js';
import type { OriginCustomers } from './origin-customers.js';
import { isSearchable, worstSearchIndexStatus } from './ports/search-index-catalog.js';
import type { SearchIndexCatalog, SearchIndexDefinition } from './ports/search-index-catalog.js';
import type { TicketListReader } from './ports/ticket-list.reader.js';
import { TICKET_SEARCH_ENGINES } from './ports/ticket-search.js';
import type { TicketSearch, TicketSearchCriteria, TicketSearchEngine, TicketSearchRestriction } from './ports/ticket-search.js';
import type { TicketSearchSettings } from './ports/ticket-search-settings.js';
import { decodeSearchCursor, encodeSearchCursor } from './search-tickets-cursor.js';
import type { TicketListFilterQuery, TicketListFilters } from './ticket-list-filters.js';
import type { TicketSlaReadout } from './ticket-sla-readout.js';

/** ADR-0082 §5: the most matches a search answers; the engine is asked for one more, to tell a truncated answer. */
export const SEARCH_RESULT_CAP = 200;
export const DEFAULT_SEARCH_PAGE_SIZE = 25;
export const MAX_SEARCH_PAGE_SIZE = 50;
/** ADR-0082 §5: the length of the text, in characters (code points) of its NFC form once trimmed. The HTTP contract refuses it first; this holds without it. */
export const MIN_SEARCH_TEXT = 3;
export const MAX_SEARCH_TEXT = 200;
/** How long the use case keeps where the Atlas index of an organization stands (`READY` or not) before asking the catalog again. */
export const SEARCH_READINESS_TTL_MS = 60_000;
/** How long an Atlas Search query may take before the search falls back to the text indexes (ADR-0082 §3: «tiempo agotado»). */
export const ATLAS_SEARCH_MAX_MS = 3000;
/** How long the catalog may take to say where the Atlas index stands (index metadata: a short round trip) before the search falls back (T5 review). */
export const SEARCH_CATALOG_MAX_MS = 1000;
/** How long a catalog that failed or did not answer is not asked again for an organization: an outage does not cost every search its round trip (T5 review). */
export const SEARCH_CATALOG_RETRY_MS = 10_000;

/**
 * Why a search was answered by the text indexes although the organization chose Atlas Search (`none`: it was not, or Atlas answered): the index is not `READY`
 * (`not_ready`; `outdated` when it only waits for the declared definition, phase C), the catalog could not tell (or did not answer in time: `catalog_timeout`), the store has no search, Atlas did not answer in time or failed, or it stopped at its candidate cap with a short answer.
 */
export const SEARCH_FALLBACKS = ['none', 'not_ready', 'outdated', 'catalog_failed', 'catalog_timeout', 'unavailable', 'timeout', 'failed', 'candidate_cap'] as const;
export type SearchFallback = (typeof SEARCH_FALLBACKS)[number];

/** Whether a search answered (`ok`) or its engine threw (`failed`: the text indexes failed, and there is nothing behind them). */
export const SEARCH_OUTCOMES = ['ok', 'failed'] as const;

/** ADR-0082 §3, §7: a series per engine, fallback and outcome; never the text, an actor or a tenant. */
export const TICKET_SEARCHES = counter('tasuke_ticket_searches_total', 'Ticket text searches, by the engine that answered (or failed), why it fell back to the text indexes (none: it did not) and the outcome.', {
  engine: { oneOf: TICKET_SEARCH_ENGINES },
  fallback: { oneOf: SEARCH_FALLBACKS },
  outcome: { oneOf: SEARCH_OUTCOMES },
});
export const TICKET_SEARCH_DURATION = histogram('tasuke_ticket_search_duration_seconds', 'Seconds a ticket text search took, rows read included, by the engine that answered (or failed) and the outcome.', { engine: { oneOf: TICKET_SEARCH_ENGINES }, outcome: { oneOf: SEARCH_OUTCOMES } }, [
  0.01, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5,
]);

/** The text, the filters of the list (ADR-0082 §5: the same as `GET /v1/tickets`, without the exact lookups by number, which are their own path) and the page. */
export interface SearchTicketsQuery extends Omit<TicketListFilterQuery, 'number' | 'zendeskNumber'> {
  /** An agent, as for the list. */
  readonly actor: ActorRef;
  /** What the agent typed. PERSONAL DATA (ADR-0082 §7): never logged, measured, kept or repeated in an error. */
  readonly text: string;
  /** Tickets per page, from 1 to 50; 25 when it is not given. */
  readonly limit?: number;
  /** Where the previous page ended: the `nextCursor` it answered. */
  readonly cursor?: string;
  /**
   * ADR-0104 §6: what the search may match, for a caller other than the panel (the MCP: the fields of the ticket and the public messages of some products). Absent
   * for the panel, whose search is unchanged. The caller decides it (its own permissions); this use case hands it to the engine as it is.
   */
  readonly restriction?: TicketSearchRestriction;
}

/** ADR-0082 §5: a page of the matches, as rows of the list, most relevant first. */
export interface TicketSearchPage {
  readonly items: readonly TicketListItem[];
  /** Where the next page begins; absent on the last one. */
  readonly nextCursor?: string;
  /** ADR-0082 §3: the organization chose Atlas Search and the text indexes answered (whole words only). Choosing the text indexes is never degraded. */
  readonly degraded: boolean;
  /**
   * More than `SEARCH_RESULT_CAP` tickets match, or the text indexes stopped at their cap of messages (ADR-0082 §6 phase B): the panel asks to narrow the text or
   * the filters. An Atlas answer that stopped at its candidate cap is run on the text indexes instead (`candidate_cap`), so it never says this by itself.
   */
  readonly truncated: boolean;
}

export type SearchTicketsError = TicketListNotAllowedError | InvalidTicketQueryError | CustomFieldFilterNeedsProductError | InvalidSearchTextError;

export interface SearchTicketsDeps {
  readonly reader: TicketListReader;
  /** The scope and the filters of the list, the same as `ListTickets` (ADR-0082 §5: the same tickets an agent may list). */
  readonly filters: TicketListFilters;
  readonly sla: TicketSlaReadout;
  /** ADR-0147: who the internal requests of the page are about, as in the list; without it, no row says so. */
  readonly originCustomers?: OriginCustomers;
  /** The engine the organization chose (ADR-0082 §2). */
  readonly settings: TicketSearchSettings;
  /** Whether the Atlas indexes are `READY` where the organization's tickets live. */
  readonly catalog: SearchIndexCatalog;
  /** The Atlas Search indexes a search reads (the tickets' and the messages'), as declared: Atlas answers only when every one is ready (as declared). */
  readonly indexes: readonly SearchIndexDefinition[];
  readonly engines: { readonly text: TicketSearch; readonly atlas: TicketSearch };
  readonly clock: Clock;
  readonly logger: AppLogger;
  readonly metrics: Metrics;
  /** Bounds the Atlas query in time (`withTimeLimit`); a test passes its own, so no real timer runs. */
  readonly timeLimit: TimeLimit;
}

interface Found {
  readonly ids: readonly string[];
  /** The text indexes stopped at their cap of messages (`capped`): matches may be missing, which the answer tells as `truncated`. */
  readonly capped: boolean;
  readonly engine: TicketSearchEngine;
  readonly fallback: SearchFallback;
}

/** Why the Atlas query failed, as a closed reason: the class of the error, never its message (a driver error may echo the query, and so the text). */
function failureOf(error: unknown): SearchFallback {
  if (error instanceof GaugeReadTimeoutError) return 'timeout';
  return error instanceof Error && error.name === 'SearchUnavailableError' ? 'unavailable' : 'failed';
}

/** The class of a fault, for a log line: an identifier of the code, never the message. */
const nameOf = (error: unknown): string => (error instanceof Error ? error.constructor.name : typeof error);

/**
 * ADR-0082 §3, §5: an agent searches the tickets they may list by text (subject, excerpt and number in phase A), with the filters of the list, most relevant first.
 * The same authorization and scope as `ListTickets` (`TicketListFilters`): only agents, and what they may not list is never read. The engine is the organization's
 * choice: the text indexes, or Atlas Search once its index is `READY` (asked of the catalog at most once a minute per organization). Atlas that is not ready, that
 * fails or that does not answer in time falls back to the text indexes in the same request, and the answer says `degraded`.
 *
 * Atlas cuts its candidates at a cap before the filters of the list narrow them (T3 review): when it reached the cap and still answered fewer matches than asked,
 * the answer may be missing some, so the search runs on the text indexes instead, whose query holds the filters (degraded too: whole words only). Pushing the filters
 * into `$search` would keep prefixes and typos, but needs every filter in the Atlas index; the fallback is exact with what exists.
 *
 * At most `SEARCH_RESULT_CAP` matches: the engine is asked for one more, to say `truncated`. A page is an offset into them and every page runs the search again
 * (`search-tickets-cursor.ts`). The rows are read again with the scope and the filters (`rowsByIds`), so a ticket that changed in between is not shown.
 * It writes nothing; it logs and measures the engine, the fallback, the duration and the count, never the text (§7).
 */
/** Where the Atlas index of an organization stood when the catalog was last asked: ready (`none`), not ready or outdated, or the catalog failed (with why) and is not asked again for a while. */
type Readiness = { readonly at: number } & ({ readonly ready: 'none' | 'not_ready' | 'outdated' } | { readonly failed: 'catalog_failed' | 'catalog_timeout' });

export class SearchTickets {
  private readonly readiness = new Map<string, Readiness>();

  constructor(private readonly deps: SearchTicketsDeps) {}

  async execute(query: SearchTicketsQuery): Promise<Result<TicketSearchPage, SearchTicketsError>> {
    const { actor, text: typed, limit: asked, cursor, restriction, ...filterQuery } = query;
    const granted = this.deps.filters.scopeOf(actor);
    if (granted.isErr()) return granted;
    const text = typed.normalize('NFC').trim();
    const length = [...text].length;
    if (length < MIN_SEARCH_TEXT || length > MAX_SEARCH_TEXT) return Err(new InvalidSearchTextError());
    const paged = this.pageOf(asked, cursor);
    if (paged.isErr()) return paged;
    const resolved = await this.deps.filters.resolve(filterQuery, granted.unwrap());
    if (resolved.isErr()) return resolved;
    const filters = resolved.unwrap();
    if (filters === undefined) return Ok({ items: [], degraded: false, truncated: false });

    const started = this.deps.clock.now().getTime();
    const found = await this.searchOf(actor.tenantId, { ...filters, text, limit: SEARCH_RESULT_CAP + 1, ...(restriction === undefined ? {} : { restriction }) }, started);
    const truncated = found.ids.length > SEARCH_RESULT_CAP || found.capped;
    const matches = found.ids.slice(0, SEARCH_RESULT_CAP);
    const { limit, offset } = paged.unwrap();
    const rows = await this.deps.reader.rowsByIds(filters, matches.slice(offset, offset + limit));
    const slaOf = await this.deps.sla.viewerFor(rows.flatMap((row) => (row.sla === null ? [] : [row.productId])));
    const customerOf = await this.deps.originCustomers?.viewerFor(actor, rows);
    const items = rows.map(({ sla, ...row }): TicketListItem => {
      const view = slaOf(row.productId, sla);
      const originCustomer = customerOf?.(row.id);
      return { ...row, ...(view === undefined ? {} : { sla: view }), ...(originCustomer === undefined ? {} : { originCustomer }) };
    });
    this.report(found, matches.length, truncated, this.deps.clock.now().getTime() - started);
    const next = offset + limit;
    return Ok({ items, ...(next < matches.length ? { nextCursor: encodeSearchCursor(next) } : {}), degraded: found.fallback !== 'none', truncated });
  }

  private pageOf(asked: number | undefined, cursor: string | undefined): Result<{ limit: number; offset: number }, InvalidTicketQueryError> {
    const limit = asked ?? DEFAULT_SEARCH_PAGE_SIZE;
    if (!Number.isInteger(limit) || limit < 1 || limit > MAX_SEARCH_PAGE_SIZE) return Err(new InvalidTicketQueryError('limit'));
    if (cursor === undefined) return Ok({ limit, offset: 0 });
    const offset = decodeSearchCursor(cursor, SEARCH_RESULT_CAP);
    return offset.isNone() ? Err(new InvalidTicketQueryError('cursor')) : Ok({ limit, offset: offset.unwrap() });
  }

  /**
   * The engine the organization chose when it can answer, else the text indexes and why. A failure of the text indexes is thrown: there is nothing behind them. It is
   * measured and logged first (T5 review), with the engine, the fallback and the class of the error: never its message, which may echo the query and so the text.
   */
  private async searchOf(tenantId: string, criteria: TicketSearchCriteria, started: number): Promise<Found> {
    const byText = async (fallback: SearchFallback): Promise<Found> => {
      try {
        const found = await this.deps.engines.text.search(criteria);
        return { ids: found.ticketIds, capped: found.capped === true, engine: 'text', fallback };
      } catch (error) {
        const durationMs = this.deps.clock.now().getTime() - started;
        this.deps.logger.error('ticket_search_failed', { engine: 'text', fallback, errorName: nameOf(error), durationMs });
        this.deps.metrics.increment(TICKET_SEARCHES, { engine: 'text', fallback, outcome: 'failed' });
        this.deps.metrics.observe(TICKET_SEARCH_DURATION, durationMs / 1000, { engine: 'text', outcome: 'failed' });
        throw error;
      }
    };
    if ((await engineOf(this.deps.settings)) === 'text') return byText('none');
    const ready = await this.atlasReady(tenantId);
    if (ready !== 'none') return byText(ready);
    let fallback: SearchFallback = 'candidate_cap';
    let errorName: string | undefined;
    try {
      const found = await this.deps.timeLimit(this.deps.engines.atlas.search(criteria), ATLAS_SEARCH_MAX_MS);
      if (found.capped !== true || found.ticketIds.length >= criteria.limit) return { ids: found.ticketIds, capped: false, engine: 'atlas', fallback: 'none' };
    } catch (error) {
      fallback = failureOf(error);
      errorName = nameOf(error);
    }
    this.deps.logger.warn('ticket_search_fell_back', { reason: fallback, ...(errorName === undefined ? {} : { errorName }) });
    return byText(fallback);
  }

  /**
   * `none` when every Atlas index of the organization is `READY` (ADR-0082 §6 phase B: the tickets' and the messages'), else `outdated` when the worst of them
   * only waits for the declared definition (phase C: its previous one may lack a path the query uses) or `not_ready`, kept for `SEARCH_READINESS_TTL_MS`. The catalog is a round trip to the store, bounded like the Atlas query
   * (`SEARCH_CATALOG_MAX_MS`); one that fails or does not answer is not asked again for `SEARCH_CATALOG_RETRY_MS`, so an outage falls back at once (T5 review).
   */
  private async atlasReady(tenantId: string): Promise<'none' | 'not_ready' | 'outdated' | 'catalog_failed' | 'catalog_timeout'> {
    const now = this.deps.clock.now().getTime();
    const known = this.readiness.get(tenantId);
    if (known !== undefined && 'failed' in known && now - known.at < SEARCH_CATALOG_RETRY_MS) {
      this.deps.logger.warn('ticket_search_fell_back', { reason: known.failed });
      return known.failed;
    }
    if (known !== undefined && 'ready' in known && now - known.at < SEARCH_READINESS_TTL_MS) return known.ready;
    try {
      const statuses = await this.deps.timeLimit(Promise.all(this.deps.indexes.map((index) => this.deps.catalog.status(index))), SEARCH_CATALOG_MAX_MS);
      const worst = worstSearchIndexStatus(statuses);
      const ready = isSearchable(worst) ? 'none' : worst === 'outdated' ? 'outdated' : 'not_ready';
      this.readiness.set(tenantId, { ready, at: now });
      return ready;
    } catch (error) {
      const failed = error instanceof GaugeReadTimeoutError ? 'catalog_timeout' : 'catalog_failed';
      this.readiness.set(tenantId, { failed, at: now });
      this.deps.logger.warn('ticket_search_fell_back', { reason: failed, errorName: nameOf(error) });
      return failed;
    }
  }

  private report(found: Found, count: number, truncated: boolean, durationMs: number): void {
    const { engine, fallback } = found;
    this.deps.logger.info('ticket_searched', { engine, degraded: fallback !== 'none', fallback, count, truncated, durationMs });
    this.deps.metrics.increment(TICKET_SEARCHES, { engine, fallback, outcome: 'ok' });
    this.deps.metrics.observe(TICKET_SEARCH_DURATION, durationMs / 1000, { engine, outcome: 'ok' });
  }
}
