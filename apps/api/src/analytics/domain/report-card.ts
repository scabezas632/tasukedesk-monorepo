import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { STATUS_CATEGORIES } from '../../shared/kernel/status-category.js';
import { characterCount } from '../../shared/kernel/text.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { InvalidReportCardError } from './report-dashboard.errors.js';
import type { ReportCardField, ReportCardFieldReason } from './report-dashboard.errors.js';

/** What a measure counts: the tickets of the product, its escalations or its internal requests (ADR-0192 §2). */
export type ReportSubject = 'TICKETS' | 'ESCALATIONS' | 'REQUESTS';

/**
 * How the figures of a measure are read: how many (`COUNT`), how many there were at an instant, which never add up from one to the next (`STOCK`), how long, as a
 * median and an average (`DURATION`), or which part met its target (`RATIO`).
 */
export type ReportMeasureKind = 'COUNT' | 'STOCK' | 'DURATION' | 'RATIO';

interface ReportMeasureTraits {
  readonly subject: ReportSubject;
  readonly kind: ReportMeasureKind;
}

const MEASURES = {
  TICKETS_CREATED: { subject: 'TICKETS', kind: 'COUNT' },
  TICKETS_RESOLVED: { subject: 'TICKETS', kind: 'COUNT' },
  TICKETS_REOPENED: { subject: 'TICKETS', kind: 'COUNT' },
  TICKETS_OPEN: { subject: 'TICKETS', kind: 'STOCK' },
  FIRST_RESPONSE_TIME: { subject: 'TICKETS', kind: 'DURATION' },
  RESOLUTION_TIME: { subject: 'TICKETS', kind: 'DURATION' },
  FIRST_RESPONSE_SLA: { subject: 'TICKETS', kind: 'RATIO' },
  RESOLUTION_SLA: { subject: 'TICKETS', kind: 'RATIO' },
  TIME_IN_STATUS: { subject: 'TICKETS', kind: 'DURATION' },
  ESCALATIONS_OPENED: { subject: 'ESCALATIONS', kind: 'COUNT' },
  ESCALATIONS_RESOLVED: { subject: 'ESCALATIONS', kind: 'COUNT' },
  ESCALATIONS_RETURNED: { subject: 'ESCALATIONS', kind: 'COUNT' },
  ESCALATION_RESOLUTION_TIME: { subject: 'ESCALATIONS', kind: 'DURATION' },
  REQUESTS_SENT: { subject: 'REQUESTS', kind: 'COUNT' },
  REQUESTS_RECEIVED: { subject: 'REQUESTS', kind: 'COUNT' },
  REQUEST_WAITING_TIME: { subject: 'REQUESTS', kind: 'DURATION' },
} as const satisfies Record<string, ReportMeasureTraits>;

export type ReportMeasure = keyof typeof MEASURES;
export const REPORT_MEASURES: readonly ReportMeasure[] = Object.freeze(Object.keys(MEASURES) as ReportMeasure[]);
export const reportMeasureOf = (measure: ReportMeasure): ReportMeasureTraits => MEASURES[measure];

/** The two clocks a time is told in: every hour, or the hours of the product's current calendar. */
export type ReportHours = 'ELAPSED' | 'BUSINESS';
export type ReportTimeStep = 'DAY' | 'WEEK' | 'MONTH';
export type ReportShape = 'FIGURE' | 'BARS' | 'LINE' | 'TABLE';

/** What a dashboard is of: one product, or a list of products of the organization (ADR-0192 §8). */
export type ReportScope = 'PRODUCT' | 'ORGANIZATION';

/**
 * `PRODUCT` is the other product of an internal request. `OWN_PRODUCT` is the one a ticket, an escalation or a request was counted in, which only tells something apart over several.
 * `PRODUCT_GROUP` and `ALIAS` are the ones of the widget the ticket was opened with (ADR-0116 §8).
 */
export type ReportDimension =
  | 'TIME' | 'STATUS' | 'STATUS_CATEGORY' | 'PRIORITY' | 'TOPIC' | 'ASSIGNEE' | 'COMPANY' | 'SOURCE' | 'TAG' | 'PRODUCT_GROUP' | 'ALIAS' | 'CUSTOM_FIELD' | 'TEAM' | 'PRODUCT' | 'OWN_PRODUCT';
type PlainDimension = Exclude<ReportDimension, 'TIME' | 'CUSTOM_FIELD'>;

export type ReportGrouping = { readonly by: 'TIME'; readonly step: ReportTimeStep } | { readonly by: 'CUSTOM_FIELD'; readonly fieldId: string } | { readonly by: PlainDimension };

/** An id, a member of a closed set or the option of a custom field; null is «without»: a ticket with no topic, no company, no assignee. */
export type ReportValue = string | null;

/** Only the ones with any of these values. Several filters are all met at once. */
export type ReportFilter =
  | { readonly by: 'CUSTOM_FIELD'; readonly fieldId: string; readonly values: readonly ReportValue[] }
  | { readonly by: PlainDimension; readonly values: readonly ReportValue[] };

/** Where a card is, in whole cells of the grid of its dashboard: its first column and row, from 0, and how many it takes. Gaps between cards are allowed. */
export interface ReportCardPlace {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/** What a card shows (ADR-0192 §1 to §3): enough to compute it. Ids, never a result (§5). */
export interface ReportCardDefinition {
  readonly title: string;
  readonly measure: ReportMeasure;
  /** Null unless the measure is a time. */
  readonly hours: ReportHours | null;
  readonly groupings: readonly ReportGrouping[];
  readonly filters: readonly ReportFilter[];
  readonly shape: ReportShape;
}

/** ADR-0192 §1: one chart of a dashboard, in its place. */
export interface ReportCardInput extends ReportCardDefinition {
  readonly place: ReportCardPlace;
}

export interface ReportCard extends ReportCardInput {
  readonly id: string;
}

export const MAX_REPORT_CARD_TITLE = 80;
/** The same on any screen: a wider one has wider columns, never more of them. */
export const REPORT_GRID_COLUMNS = 24;
/** Under it not even a figure can be read. The panel asks for more of a chart. */
export const MIN_REPORT_CARD_SIZE = Object.freeze({ w: 4, h: 3 });
/** Bounds so that a dashboard stays a page: a card is never taller than a screen or so, and the last row is never out of reach. */
export const MAX_REPORT_CARD_ROWS = 24;
export const MAX_REPORT_GRID_ROWS = 600;
export const MAX_REPORT_GROUPINGS = 2;
/** Not fixed by the ADR: bounds so that a request cannot grow a document without limit. */
export const MAX_REPORT_FILTERS = 10;
export const MAX_REPORT_FILTER_VALUES = 50;
export const MAX_REPORT_OPTION_LENGTH = 200;

const DIMENSIONS: Readonly<Record<ReportScope, Readonly<Record<ReportSubject, readonly ReportDimension[]>>>> = {
  PRODUCT: {
    TICKETS: ['TIME', 'STATUS', 'STATUS_CATEGORY', 'PRIORITY', 'TOPIC', 'ASSIGNEE', 'COMPANY', 'SOURCE', 'TAG', 'PRODUCT_GROUP', 'ALIAS', 'CUSTOM_FIELD'],
    ESCALATIONS: ['TIME', 'TEAM'],
    REQUESTS: ['TIME', 'PRODUCT'],
  },
  // §8: only what means the same in every product. A custom field is one of the organization, and how each agent does is never told.
  ORGANIZATION: {
    TICKETS: ['TIME', 'OWN_PRODUCT', 'STATUS_CATEGORY', 'PRIORITY', 'COMPANY', 'SOURCE', 'PRODUCT_GROUP', 'ALIAS', 'CUSTOM_FIELD'],
    ESCALATIONS: ['TIME', 'OWN_PRODUCT', 'TEAM'],
    REQUESTS: ['TIME', 'OWN_PRODUCT', 'PRODUCT'],
  },
};
export const REPORT_DIMENSIONS: readonly ReportDimension[] = Object.freeze([...new Set(Object.values(DIMENSIONS).flatMap((subjects) => Object.values(subjects).flat()))]);

/** The values of `ticketing` a filter may name, mirrored here because the domain imports no other context: a test fails when they diverge. */
export const REPORT_PRIORITIES: readonly string[] = Object.freeze(['LOW', 'NORMAL', 'HIGH', 'URGENT']);
export const REPORT_SOURCES: readonly string[] = Object.freeze(['WEB', 'EMAIL', 'API', 'INTERNAL']);

const CLOSED_SETS: Partial<Record<ReportDimension, readonly string[]>> = { PRIORITY: REPORT_PRIORITIES, SOURCE: REPORT_SOURCES, STATUS_CATEGORY: STATUS_CATEGORIES };
/** What a ticket may be without. */
const OPTIONAL: ReadonlySet<ReportDimension> = new Set(['TOPIC', 'ASSIGNEE', 'COMPANY', 'TAG', 'PRODUCT_GROUP', 'ALIAS', 'CUSTOM_FIELD']);
const SHAPES: Readonly<Record<ReportShape, (groupings: readonly ReportGrouping[]) => boolean>> = {
  FIGURE: (groupings) => groupings.length === 0,
  BARS: (groupings) => groupings.length > 0,
  LINE: (groupings) => groupings[0]?.by === 'TIME',
  TABLE: () => true,
};

type Refused = Result<never, InvalidReportCardError>;
const refuse = (field: ReportCardField, reason: ReportCardFieldReason): Refused => Err(new InvalidReportCardError(field, reason));

/** Two groupings, or two filters, of the same thing: the custom fields are one dimension each. */
const keyOf = (part: ReportGrouping | ReportFilter): string => (part.by === 'CUSTOM_FIELD' ? `${part.by}:${part.fieldId}` : part.by);
const hasRepeated = (keys: readonly ReportValue[]): boolean => new Set(keys).size < keys.length;

function groupingsOf(dimensions: readonly ReportDimension[], groupings: readonly ReportGrouping[]): Result<ReportGrouping[], InvalidReportCardError> {
  if (groupings.length > MAX_REPORT_GROUPINGS) return refuse('groupings', 'TOO_MANY');
  const made: ReportGrouping[] = [];
  for (const grouping of groupings) {
    if (!dimensions.includes(grouping.by)) return refuse('groupings', 'NOT_FOR_MEASURE');
    if (grouping.by !== 'CUSTOM_FIELD') made.push(grouping);
    else {
      const fieldId = canonicalUuid(grouping.fieldId);
      if (fieldId === undefined) return refuse('groupings', 'INVALID');
      made.push({ by: 'CUSTOM_FIELD', fieldId });
    }
  }
  if (hasRepeated(made.map(keyOf))) return refuse('groupings', 'REPEATED');
  if (made.slice(1).some(({ by }) => by === 'TIME')) return refuse('groupings', 'TIME_NOT_FIRST');
  return Ok(made);
}

/** One value of a filter as it is stored, or undefined when it cannot be one: a member of a closed set, an option of a field, or an id. */
function filterValueOf(by: ReportDimension, value: ReportValue): ReportValue | undefined {
  if (value === null) return OPTIONAL.has(by) ? value : undefined;
  const closed = CLOSED_SETS[by];
  if (closed !== undefined) return closed.includes(value) ? value : undefined;
  if (by === 'CUSTOM_FIELD') return value !== '' && characterCount(value) <= MAX_REPORT_OPTION_LENGTH ? value : undefined;
  return canonicalUuid(value);
}

function filtersOf(dimensions: readonly ReportDimension[], filters: readonly ReportFilter[]): Result<ReportFilter[], InvalidReportCardError> {
  if (filters.length > MAX_REPORT_FILTERS) return refuse('filters', 'TOO_MANY');
  const made: ReportFilter[] = [];
  for (const filter of filters) {
    // The time is the period of the dashboard, never a filter.
    if ((filter.by as ReportDimension) === 'TIME' || !dimensions.includes(filter.by)) return refuse('filters', 'NOT_FOR_MEASURE');
    if (filter.values.length === 0) return refuse('filters', 'REQUIRED');
    if (filter.values.length > MAX_REPORT_FILTER_VALUES) return refuse('filters', 'TOO_MANY');
    const values = filter.values.map((value) => filterValueOf(filter.by, value)).filter((value) => value !== undefined);
    if (values.length < filter.values.length) return refuse('filters', 'INVALID');
    if (hasRepeated(values)) return refuse('filters', 'REPEATED');
    if (filter.by !== 'CUSTOM_FIELD') made.push({ by: filter.by, values });
    else {
      const fieldId = canonicalUuid(filter.fieldId);
      if (fieldId === undefined) return refuse('filters', 'INVALID');
      made.push({ by: 'CUSTOM_FIELD', fieldId, values });
    }
  }
  return hasRepeated(made.map(keyOf)) ? refuse('filters', 'REPEATED') : Ok(made);
}

/** What can be computed and drawn, or the first rule of ADR-0192 it breaks. */
export function definitionOf(input: ReportCardDefinition, scope: ReportScope = 'PRODUCT'): Result<ReportCardDefinition, InvalidReportCardError> {
  const title = input.title.trim().normalize('NFC');
  if (title === '') return refuse('title', 'REQUIRED');
  if (characterCount(title) > MAX_REPORT_CARD_TITLE) return refuse('title', 'TOO_LONG');

  const isTime = reportMeasureOf(input.measure).kind === 'DURATION';
  if (isTime && input.hours === null) return refuse('hours', 'REQUIRED');
  if (!isTime && input.hours !== null) return refuse('hours', 'NOT_FOR_MEASURE');

  const dimensions = DIMENSIONS[scope][reportMeasureOf(input.measure).subject];
  const groupings = groupingsOf(dimensions, input.groupings);
  if (groupings.isErr()) return Err(groupings.unwrapErr());
  const filters = filtersOf(dimensions, input.filters);
  if (filters.isErr()) return Err(filters.unwrapErr());
  if (!SHAPES[input.shape](groupings.unwrap())) return refuse('shape', 'NOT_FOR_GROUPINGS');

  return Ok({ title, measure: input.measure, hours: input.hours, groupings: groupings.unwrap(), filters: filters.unwrap(), shape: input.shape });
}

const within = (value: number, least: number, most: number): boolean => Number.isInteger(value) && value >= least && value <= most;
const isOnGrid = ({ x, y, w, h }: ReportCardPlace): boolean =>
  within(w, MIN_REPORT_CARD_SIZE.w, REPORT_GRID_COLUMNS) && within(h, MIN_REPORT_CARD_SIZE.h, MAX_REPORT_CARD_ROWS) && within(x, 0, REPORT_GRID_COLUMNS - w) && within(y, 0, MAX_REPORT_GRID_ROWS - h);

/** A card of a dashboard: what it shows, and where. */
export function cardOf(id: string, input: ReportCardInput, scope: ReportScope = 'PRODUCT'): Result<ReportCard, InvalidReportCardError> {
  const definition = definitionOf(input, scope);
  if (definition.isErr()) return Err(definition.unwrapErr());
  if (!isOnGrid(input.place)) return refuse('place', 'INVALID');
  const { x, y, w, h } = input.place;
  return Ok({ id, ...definition.unwrap(), place: { x, y, w, h } });
}

/** Two places with a cell in common. */
export const overlap = (one: ReportCardPlace, other: ReportCardPlace): boolean => one.x < other.x + other.w && other.x < one.x + one.w && one.y < other.y + other.h && other.y < one.y + one.h;

/** From the top, and each row from its start: the order cards are read in, and the one they have where only one fits beside another. */
export const inReadingOrder = <T extends { readonly place: ReportCardPlace }>(cards: readonly T[]): T[] => [...cards].sort((a, b) => a.place.y - b.place.y || a.place.x - b.place.x);

/** ADR-0192 §4: the card tells figures of agents, grouped or filtered by one: only for a SUPERVISOR or above (user decision 2026-10-28, ADR-0089). */
export const isAboutAssignees = ({ groupings, filters }: Pick<ReportCard, 'groupings' | 'filters'>): boolean => [...groupings, ...filters].some(({ by }) => by === 'ASSIGNEE');
