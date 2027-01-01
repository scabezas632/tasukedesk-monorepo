import { encodeIdCursor, pageBounds } from '../../shared/application/page-query.js';
import { InvalidListQueryError } from '../../shared/kernel/domain-error.js';
import type { ProductAdministrationNotAllowedError, ProductNotFoundError } from '../../shared/kernel/product-access.errors.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { definitionOf } from '../domain/report-card.js';
import type { ReportCardDefinition, ReportGrouping, ReportHours, ReportMeasure, ReportValue } from '../domain/report-card.js';
import { ReportCardNotFoundError } from '../domain/report-dashboard.errors.js';
import type { InvalidReportCardError, ReportDashboardNotFoundError, ReportPeriodTooLargeError } from '../domain/report-dashboard.errors.js';
import type { ReportCatalogReader, ReportFieldDefinition } from './ports/report-catalog.reader.js';
import { isNamed } from './report-calculator.js';
import type { ReportCalculation, ReportCalculator, ReportDays, ReportMissing } from './report-calculator.js';
import { loadVisible } from './report-dashboard-reading.js';
import type { ReportDashboardQuery, ReportDashboardReadingDeps } from './report-dashboard-reading.js';
import { groupIdOf, OTHERS } from './report-figures.js';
import type { ReportFigures, ReportGroup, ReportKey } from './report-figures.js';
import { oneProduct } from './reported-products.js';
import type { ReportedProducts } from './reported-products.js';

/** What turns a card into its figures, whatever its dashboard is of. */
export interface ReportResultDeps {
  readonly calculator: ReportCalculator;
  readonly catalog: ReportCatalogReader;
}
export interface ReportCardResultsDeps extends ReportDashboardReadingDeps, ReportResultDeps {}

/** What a group is of. */
export interface ReportKeyView {
  /** `NONE` is «without»: a ticket with no topic, no company, no assignee. `OTHERS` joins the groups a chart does not draw. */
  readonly kind: 'VALUE' | 'NONE' | 'OTHERS';
  /** The first day of a slice of time, an id, a member of a closed set or the option of a field. Null unless it is a `VALUE`. */
  readonly value: string | null;
  /** Of an id or an option. Null for a day and a closed set, which the client names, and for something that is no longer in the product. */
  readonly name: string | null;
}

export interface ReportGroupView {
  /** Opaque: what asks for the tickets behind it. */
  readonly id: string;
  /** One per grouping of the card, in its order. */
  readonly keys: readonly ReportKeyView[];
  readonly figures: ReportFigures;
}

/** A grouping of the card; one by a custom field, with the name and the type the field has now. */
export type ReportGroupingView = ReportGrouping | (Extract<ReportGrouping, { by: 'CUSTOM_FIELD' }> & Pick<ReportFieldDefinition, 'name' | 'type'>);

export interface ReportCardResultView extends ReportDays {
  readonly timeZone: string;
  readonly measure: ReportMeasure;
  readonly hours: ReportHours | null;
  readonly groupings: readonly ReportGroupingView[];
  /** What the card names and is no longer in the product: when there is any, there are no figures. */
  readonly missing: readonly ReportMissing[];
  readonly figures: {
    readonly total: ReportFigures;
    /** The rows of the table, and how many more there are. */
    readonly groups: readonly ReportGroupView[];
    readonly groupsLeftOut: number;
    /** What the chart draws: the same groups, or the largest ones and the rest joined. */
    readonly chart: readonly ReportGroupView[];
    /** Something is in more than one row: they add up to more than the total. */
    readonly overlaps: boolean;
    /** The period has imported tickets that this measure cannot count. */
    readonly importedLeftOut: boolean;
  } | null;
}

export interface SavedReportCardQuery extends ReportDashboardQuery, ReportDays {
  readonly reportDashboardId: string;
  readonly cardId: string;
}

export type CalculationError = ProductNotFoundError | ReportPeriodTooLargeError;
type SavedCardError = ProductAdministrationNotAllowedError | ReportDashboardNotFoundError | ReportCardNotFoundError;

/**
 * A saved card the caller reads (ADR-0192 §4, §9): of a dashboard their role sees, and never one with figures of agents below SUPERVISOR. A card they may not read
 * is told like one that does not exist.
 */
async function loadCard(deps: ReportCardResultsDeps, query: SavedReportCardQuery): Promise<Result<{ readonly productId: string; readonly card: ReportCardDefinition }, SavedCardError>> {
  const productId = canonicalUuid(query.productId) ?? query.productId;
  const role = deps.policy.member(query.actor, productId);
  if (role.isErr()) return Err(role.unwrapErr());
  const dashboard = await loadVisible(deps, role.unwrap(), productId, query.reportDashboardId);
  if (dashboard.isErr()) return Err(dashboard.unwrapErr());
  const cardId = canonicalUuid(query.cardId);
  const card = deps.policy.cardsFor(role.unwrap(), dashboard.unwrap().toSnapshot().cards).find((one) => one.id === cardId);
  return card === undefined ? Err(new ReportCardNotFoundError()) : Ok({ productId, card });
}

/** The names the options were given on the tickets, by field: a list only the product knows is in no catalog. */
function optionNamesOf(card: ReportCardDefinition, calculation: ReportCalculation): ReadonlyMap<string, ReadonlyMap<string, string>> {
  const names = new Map(card.groupings.flatMap((grouping) => (grouping.by === 'CUSTOM_FIELD' ? [[grouping.fieldId, new Map<string, string>()] as const] : [])));
  if (names.size === 0) return names;
  for (const { options } of calculation.figures?.tickets ?? []) {
    for (const [fieldId, known] of names) for (const { value, label } of options.get(fieldId) ?? []) if (label !== null) known.set(value, label);
  }
  // The catalog says the name an option has now.
  for (const [fieldId, known] of names) for (const [value, name] of calculation.fields.get(fieldId)?.options ?? []) known.set(value, name);
  return names;
}

/** The calculation of a card as the API answers it, with a name for everything that has one. */
async function viewOf(catalog: ReportCatalogReader, products: ReportedProducts, card: ReportCardDefinition, days: ReportDays, calculation: ReportCalculation): Promise<ReportCardResultView> {
  const { timeZone, missing, fields, figures } = calculation;
  const shown: readonly ReportGroup[] = figures === null ? [] : [...figures.groups, ...figures.chart];
  const options = optionNamesOf(card, calculation);
  const names = await Promise.all(
    card.groupings.map((grouping, index): Promise<ReadonlyMap<string, string>> => {
      if (grouping.by === 'CUSTOM_FIELD') return Promise.resolve(options.get(grouping.fieldId) ?? new Map<string, string>());
      if (!isNamed(grouping.by)) return Promise.resolve(new Map());
      const ids = new Set(shown.flatMap(({ keys }) => (typeof keys[index] === 'string' ? [keys[index]] : [])));
      return ids.size === 0 ? Promise.resolve(new Map()) : catalog.namesOf(products, grouping.by, [...ids]);
    }),
  );
  const keyOf = (key: ReportKey, index: number): ReportKeyView => {
    if (key === OTHERS) return { kind: 'OTHERS', value: null, name: null };
    const value: ReportValue = key;
    return value === null ? { kind: 'NONE', value, name: null } : { kind: 'VALUE', value, name: names[index]?.get(value) ?? null };
  };
  const groupOf = ({ keys, figures: own }: ReportGroup): ReportGroupView => ({ id: groupIdOf(keys), keys: keys.map(keyOf), figures: own });
  return {
    from: days.from,
    to: days.to,
    timeZone,
    measure: card.measure,
    hours: card.hours,
    groupings: card.groupings.map((grouping) => {
      const field = grouping.by === 'CUSTOM_FIELD' ? fields.get(grouping.fieldId) : undefined;
      return grouping.by === 'CUSTOM_FIELD' && field !== undefined ? { ...grouping, name: field.name, type: field.type } : grouping;
    }),
    missing,
    figures:
      figures === null
        ? null
        : {
            total: figures.total,
            groups: figures.groups.map(groupOf),
            groupsLeftOut: figures.groupsLeftOut,
            chart: figures.chart.map(groupOf),
            overlaps: figures.overlaps,
            importedLeftOut: figures.importedLeftOut,
          },
  };
}

/** The figures of a card between two days, with a name for everything that has one. */
export async function resultOf(deps: ReportResultDeps, products: ReportedProducts, card: ReportCardDefinition, days: ReportDays): Promise<Result<ReportCardResultView, CalculationError>> {
  const calculated = await deps.calculator.calculate(products, card, days);
  return calculated.isErr() ? Err(calculated.unwrapErr()) : Ok(await viewOf(deps.catalog, products, card, days, calculated.unwrap()));
}

/** The result of one saved card. Each card is asked for apart: a slow one does not hold the others (ADR-0192 §5). */
export class GetReportCardResult {
  constructor(private readonly deps: ReportCardResultsDeps) {}

  async execute(query: SavedReportCardQuery): Promise<Result<ReportCardResultView, SavedCardError | CalculationError>> {
    const loaded = await loadCard(this.deps, query);
    if (loaded.isErr()) return Err(loaded.unwrapErr());
    const { productId, card } = loaded.unwrap();
    return resultOf(this.deps, oneProduct(productId), card, query);
  }
}

/** Tries a card that is not saved: only who creates dashboards, because it is a query of the caller's own (ADR-0192 §9). */
export class PreviewReportCard {
  constructor(private readonly deps: ReportCardResultsDeps) {}

  async execute(
    query: ReportDashboardQuery & ReportDays & { readonly card: ReportCardDefinition },
  ): Promise<Result<ReportCardResultView, ProductAdministrationNotAllowedError | InvalidReportCardError | CalculationError>> {
    const productId = canonicalUuid(query.productId) ?? query.productId;
    const creator = this.deps.policy.creator(query.actor, productId);
    if (creator.isErr()) return Err(creator.unwrapErr());
    const card = definitionOf(query.card);
    if (card.isErr()) return Err(card.unwrapErr());
    return resultOf(this.deps, oneProduct(productId), card.unwrap(), query);
  }
}

/** Ids only: `ticketing` builds the rows, with its own rules of who reads a ticket (ADR-0192 §6). */
export interface ReportCardTicketsPage {
  /** The newest first. */
  readonly ticketIds: readonly string[];
  readonly nextCursor: string | null;
  /** How many tickets are behind the figure, on every page. */
  readonly total: number;
}

export interface ReportCardTicketsPageQuery extends ReportDays {
  /** The `id` of a group of the result; without it, the total of the card. */
  readonly group?: string | undefined;
  readonly limit?: number | undefined;
  readonly cursor?: string | undefined;
}

export type ListReportCardTicketsQuery = SavedReportCardQuery & ReportCardTicketsPageQuery;

export async function ticketsBehind(
  { calculator }: ReportResultDeps,
  products: ReportedProducts,
  card: ReportCardDefinition,
  query: ReportCardTicketsPageQuery,
): Promise<Result<ReportCardTicketsPage, CalculationError | InvalidListQueryError>> {
  const bounds = pageBounds(query);
  if (!bounds.ok) return Err(new InvalidListQueryError(bounds.field));
  const calculated = await calculator.calculate(products, card, query);
  if (calculated.isErr()) return Err(calculated.unwrapErr());

  // A UUIDv7 is in the order of creation, and that order does not change between two pages.
  const all = [...(calculated.unwrap().figures?.ticketsOf(query.group) ?? [])].sort((a, b) => (a < b ? 1 : a > b ? -1 : 0));
  const { limit, after } = bounds;
  const left = after === undefined ? all : all.filter((ticketId) => ticketId < after);
  const ticketIds = left.slice(0, limit);
  const last = ticketIds.at(-1);
  return Ok({ ticketIds, nextCursor: left.length > limit && last !== undefined ? encodeIdCursor(last) : null, total: all.length });
}

/** The tickets behind a figure, from the same calculation that gave it. */
export class ListReportCardTickets {
  constructor(private readonly deps: ReportCardResultsDeps) {}

  async execute(query: ListReportCardTicketsQuery): Promise<Result<ReportCardTicketsPage, SavedCardError | CalculationError | InvalidListQueryError>> {
    const loaded = await loadCard(this.deps, query);
    if (loaded.isErr()) return Err(loaded.unwrapErr());
    const { productId, card } = loaded.unwrap();
    return ticketsBehind(this.deps, oneProduct(productId), card, query);
  }
}
