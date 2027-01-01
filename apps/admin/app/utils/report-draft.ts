import type {
  Company, CreateOrganizationReportDashboardRequest, CreateReportDashboardRequest, CustomField, OrganizationReportDashboard, ProductAlias, ReportCard, ReportCardDefinition, ReportCardInput, ReportDashboard, ReportFilter, ReportGrouping,
  Team,
} from '@tasuke/sdk';
import { createLookup, EMPTY_DIRECTORY } from './directory';
import type { Directory } from './directory';
import { aliasName, groupChoices } from './report-entry-filters';
import { freePlace, newSize } from './report-layout';
import { REPORT_MEASURES } from './report-results';
import type { ReportDimension, ReportMeasure, ReportSubject } from './report-results';

/**
 * ADR-0192 §1 to §3: a dashboard while it is written. What each measure is grouped, filtered and drawn by is the API's rule (`report-card.ts` in `analytics`); it is repeated here so that the editor
 * offers only what can be saved, and every change of a card leaves another that can be computed.
 */
export interface DraftCard extends ReportCardInput {
  /** What the card is on screen, from before the API gives it an id. */
  readonly key: string;
}
export type ReportShape = ReportCardInput['shape'];
export type DashboardRole = CreateReportDashboardRequest['minimumRole'];
/** What a dashboard is of: one product, or a list of them of its own (§8). */
export type DashboardScope = 'PRODUCT' | 'ORGANIZATION';
export type StoredDashboard = ReportDashboard | OrganizationReportDashboard;
export interface DashboardDraft {
  readonly name: string;
  /** The products of one of several, in the order they were chosen: its days are in the time zone of the first. Empty in one of a product. */
  readonly productIds: readonly string[];
  /** As it is typed. */
  readonly periodDays: string;
  readonly minimumRole: DashboardRole;
  readonly cards: readonly DraftCard[];
}
interface NamedProduct {
  readonly id: string;
  readonly name: string;
}
/** An alias of the widget with its group (ADR-0116 §15) and, of several products, the one it points at. */
export interface DraftAlias extends ProductAlias {
  readonly productId?: string;
}
/** The names behind what a card is grouped and filtered by. */
export interface DraftSources {
  readonly directory: Pick<Directory, 'statuses' | 'topics' | 'agents' | 'companies' | 'teams' | 'tags'>;
  readonly fields: readonly CustomField[];
  readonly aliases: readonly DraftAlias[];
  /** The other products of the organization, for the internal requests. */
  readonly products: readonly NamedProduct[];
  /** The products of a dashboard of several; without them it is of one. */
  readonly reported?: readonly NamedProduct[] | undefined;
  readonly meId?: string | undefined;
}
export const scopeOf = ({ reported }: Pick<DraftSources, 'reported'>): DashboardScope => (reported === undefined ? 'PRODUCT' : 'ORGANIZATION');
/** What `GET /api/report-dashboards/sources` answers: the names a card over several products may need, of the ones the agent may put in a dashboard. */
export interface OrganizationReportSources {
  readonly companies: readonly Company[];
  readonly teams: readonly Team[];
  /** The fields of the organization that some of those products uses (ADR-0120), each one once. */
  readonly fields: readonly CustomField[];
  readonly aliases: readonly DraftAlias[];
}
/** A product that the agent may put in a dashboard of several, where they are a supervisor or above. */
export interface ReportableProduct extends NamedProduct {
  readonly administers: boolean;
}
export interface DraftChoice {
  readonly value: string;
  readonly label: string;
  readonly group?: string;
}
type Translate = (key: string, params?: Record<string, unknown>) => string;

export const MAX_DASHBOARDS = 20;
export const MAX_DASHBOARD_CARDS = 12;
export const MIN_REPORTED_PRODUCTS = 2;
export const MAX_REPORTED_PRODUCTS = 50;
export const MAX_REPORT_NAME = 80;
export const MAX_CARD_FILTERS = 10;
export const MAX_FILTER_VALUES = 50;
export const MAX_DAYS = 366;
/** «Without»: the tickets with no topic, no company… `null` for the API, which a checkbox cannot hold. */
export const NONE_VALUE = '';

const STEPS = ['DAY', 'WEEK', 'MONTH'] as const;
export const REPORT_SHAPES: readonly ReportShape[] = ['FIGURE', 'BARS', 'LINE', 'TABLE'];
const DIMENSIONS: Readonly<Record<DashboardScope, Readonly<Record<ReportSubject, readonly ReportDimension[]>>>> = {
  PRODUCT: {
    TICKETS: ['TIME', 'STATUS', 'STATUS_CATEGORY', 'PRIORITY', 'TOPIC', 'ASSIGNEE', 'COMPANY', 'SOURCE', 'TAG', 'PRODUCT_GROUP', 'ALIAS', 'CUSTOM_FIELD'],
    ESCALATIONS: ['TIME', 'TEAM'],
    REQUESTS: ['TIME', 'PRODUCT'],
  },
  // §8: only what means the same in every product, and never how each agent does.
  ORGANIZATION: {
    TICKETS: ['TIME', 'OWN_PRODUCT', 'STATUS_CATEGORY', 'PRIORITY', 'COMPANY', 'SOURCE', 'PRODUCT_GROUP', 'ALIAS', 'CUSTOM_FIELD'],
    ESCALATIONS: ['TIME', 'OWN_PRODUCT', 'TEAM'],
    REQUESTS: ['TIME', 'OWN_PRODUCT', 'PRODUCT'],
  },
};
const OPTIONAL: ReadonlySet<ReportDimension> = new Set(['TOPIC', 'ASSIGNEE', 'COMPANY', 'TAG', 'PRODUCT_GROUP', 'ALIAS', 'CUSTOM_FIELD'])
/** Of the widget of a product group: nothing to choose where no alias points at the product. */
const OF_THE_WIDGET: ReadonlySet<ReportDimension> = new Set(['PRODUCT_GROUP', 'ALIAS']);
const CLOSED_SETS: Partial<Record<ReportDimension, { readonly words: string; readonly values: readonly string[] }>> = {
  PRIORITY: { words: 'tickets.priority', values: ['URGENT', 'HIGH', 'NORMAL', 'LOW'] },
  STATUS_CATEGORY: { words: 'tickets.category', values: ['NEW', 'OPEN', 'WAITING_CUSTOMER', 'ON_HOLD', 'SOLVED', 'CLOSED'] },
  SOURCE: { words: 'tickets.source', values: ['WEB', 'EMAIL', 'API', 'INTERNAL'] },
};
/** The fields with a closed set of answers: a text, a number or a date makes no groups. */
const GROUPING_FIELDS: ReadonlySet<CustomField['type']> = new Set(['SELECT', 'MULTI_SELECT', 'CHECKBOX']);

const dimensionsOf = (measure: ReportMeasure, scope: DashboardScope): readonly ReportDimension[] => DIMENSIONS[scope][REPORT_MEASURES[measure].subject];
const isTime = (measure: ReportMeasure): boolean => REPORT_MEASURES[measure].kind === 'DURATION';

/** What a grouping or a filter is about, as one word: `TOPIC`, `CUSTOM_FIELD:<id>`. */
export const partKey = (part: ReportGrouping | ReportFilter): string => (part.by === 'CUSTOM_FIELD' ? `CUSTOM_FIELD:${part.fieldId}` : part.by);
/** The same, with the step of the time: `TIME:WEEK`. */
export const groupingKey = (grouping: ReportGrouping): string => (grouping.by === 'TIME' ? `TIME:${grouping.step}` : partKey(grouping));
function partOf(key: string): ReportGrouping {
  const [by, detail = ''] = key.split(':');
  if (by === 'TIME') return { by, step: STEPS.find((step) => step === detail) ?? 'WEEK' };
  return by === 'CUSTOM_FIELD' ? { by, fieldId: detail } : ({ by } as ReportGrouping);
}

/** A figure is of the whole, bars need groups and a line needs time; a table takes anything. */
export function shapeFits(shape: ReportShape, groupings: readonly ReportGrouping[]): boolean {
  if (shape === 'TABLE') return true;
  if (shape === 'FIGURE') return groupings.length === 0;
  return shape === 'BARS' ? groupings.length > 0 : groupings[0]?.by === 'TIME';
}
const drawn = (card: DraftCard, groupings: ReportGrouping[]): DraftCard => ({ ...card, groupings, shape: shapeFits(card.shape, groupings) ? card.shape : groupings.length === 0 ? 'FIGURE' : 'BARS' });

/** What a card is before anybody names it. */
export type CardContent = Omit<ReportCardDefinition, 'title'>;
const ofMeasure = (measure: ReportMeasure, shape: ReportShape, groupings: ReportGrouping[] = [], hours: CardContent['hours'] = null): CardContent => ({ measure, hours, groupings, filters: [], shape });
const WEEKLY: ReportGrouping[] = [{ by: 'TIME', step: 'WEEK' }];
type GalleryGroup = { readonly group: 'VOLUME' | 'TIMES' | 'OTHERS'; readonly kinds: ReadonlyArray<{ readonly kind: string; readonly content: CardContent }> };
/** The cards somebody may start from, by what they are about; their names are `editor.gallery.kinds`. Over several products, the product and the category take the place of the topic and the status. */
export function cardGallery(scope: DashboardScope): readonly GalleryGroup[] {
  const several = scope === 'ORGANIZATION';
  return [
    {
      group: 'VOLUME',
      kinds: [
        { kind: 'created', content: ofMeasure('TICKETS_CREATED', 'BARS', WEEKLY) },
        { kind: 'resolved', content: ofMeasure('TICKETS_RESOLVED', 'BARS', WEEKLY) },
        { kind: 'open', content: ofMeasure('TICKETS_OPEN', 'FIGURE') },
        several ? { kind: 'byProduct', content: ofMeasure('TICKETS_CREATED', 'BARS', [{ by: 'OWN_PRODUCT' }]) } : { kind: 'byTopic', content: ofMeasure('TICKETS_CREATED', 'BARS', [{ by: 'TOPIC' }]) },
      ],
    },
    {
      group: 'TIMES',
      kinds: [
        { kind: 'firstResponse', content: ofMeasure('FIRST_RESPONSE_TIME', 'FIGURE', [], 'ELAPSED') },
        { kind: 'resolution', content: ofMeasure('RESOLUTION_TIME', 'FIGURE', [], 'ELAPSED') },
        { kind: 'firstResponseSla', content: ofMeasure('FIRST_RESPONSE_SLA', 'FIGURE') },
        { kind: 'resolutionSla', content: ofMeasure('RESOLUTION_SLA', 'FIGURE') },
        several
          ? { kind: 'inCategory', content: ofMeasure('TIME_IN_STATUS', 'BARS', [{ by: 'STATUS_CATEGORY' }], 'ELAPSED') }
          : { kind: 'inStatus', content: ofMeasure('TIME_IN_STATUS', 'BARS', [{ by: 'STATUS' }], 'ELAPSED') },
      ],
    },
    {
      group: 'OTHERS',
      kinds: [
        { kind: 'escalations', content: ofMeasure('ESCALATIONS_OPENED', 'BARS', [{ by: 'TEAM' }]) },
        { kind: 'requests', content: ofMeasure('REQUESTS_SENT', 'BARS', WEEKLY) },
      ],
    },
  ];
}

/** A card that is not on the dashboard yet, in a place that is free: one of the gallery, or one to write from nothing. */
export const newCard = (key: string, cards: readonly DraftCard[], content: CardContent = ofMeasure('TICKETS_CREATED', 'BARS', WEEKLY)): DraftCard => ({ key, title: '', ...content, place: freePlace(cards, newSize(content.shape)) });

export function withMeasure(card: DraftCard, measure: ReportMeasure, scope: DashboardScope = 'PRODUCT'): DraftCard {
  const fits = ({ by }: ReportGrouping | ReportFilter): boolean => dimensionsOf(measure, scope).includes(by);
  return drawn({ ...card, measure, hours: isTime(measure) ? (card.hours ?? 'BUSINESS') : null, filters: card.filters.filter(fits) }, card.groupings.filter(fits));
}

/** `key` in the place of a grouping; an empty one takes it away, and the second one becomes the first. */
export function withGrouping(card: DraftCard, index: 0 | 1, key: string): DraftCard {
  const next = card.groupings.filter((_, at) => at !== index);
  if (key !== '') next.splice(index, 0, partOf(key));
  const seen = new Set<string>();
  // The grouping just chosen stays, and the other goes when it is of the same thing.
  const chosen = key === '' ? undefined : partKey(partOf(key));
  const kept = next.filter((grouping, at) => {
    const of = partKey(grouping);
    if (seen.has(of) || (of === chosen && at !== next.findIndex((one) => partKey(one) === chosen))) return false;
    seen.add(of);
    return true;
  });
  return drawn(card, kept);
}

/** The values of one filter, added when the card does not have it; without `values` it goes. */
export function withFilter(card: DraftCard, key: string, values: readonly string[] | undefined): DraftCard {
  if (values === undefined) return { ...card, filters: card.filters.filter((filter) => partKey(filter) !== key) };
  const filter = { ...partOf(key), values: values.map((value) => (value === NONE_VALUE ? null : value)) } as ReportFilter;
  const known = card.filters.some((one) => partKey(one) === key);
  return { ...card, filters: known ? card.filters.map((one) => (partKey(one) === key ? filter : one)) : [...card.filters, filter] };
}

export type CardProblem = 'title' | 'filters';
export const cardProblem = (card: DraftCard): CardProblem | undefined => (card.title.trim() === '' ? 'title' : card.filters.some(({ values }) => values.length === 0) ? 'filters' : undefined);
/** The card tells how each agent does: only a supervisor and above sees it, whoever sees the dashboard (ADR-0192 §4). */
export const isAboutAgents = ({ groupings, filters }: Pick<DraftCard, 'groupings' | 'filters'>): boolean => [...groupings, ...filters].some(({ by }) => by === 'ASSIGNEE');

/** Whether a product is of the dashboard; one of a single product has no other. */
const isReported = ({ reported }: Pick<DraftSources, 'reported'>, productId: string | undefined): boolean => reported === undefined || reported.some(({ id }) => id === productId);

const goneName = (t: Translate): string => t('analytics.dashboards.key.gone');
/** What a filter names and cannot be read: a group or an alias of the widget may still exist, and lead to other products now. */
const unknownName = ({ by }: ReportFilter, t: Translate): string => (OF_THE_WIDGET.has(by) ? t('analytics.dashboards.key.unused') : goneName(t));
/** The dimensions of a measure as choices, a custom field each: the ones in use, and the one a card already names though it is archived or gone. */
function partChoices(measure: ReportMeasure, named: ReadonlyArray<ReportGrouping | ReportFilter>, sources: DraftSources, t: Translate): DraftChoice[] {
  const { fields, aliases } = sources;
  return dimensionsOf(measure, scopeOf(sources)).flatMap((by): DraftChoice[] => {
    if (by === 'TIME') return [];
    if (OF_THE_WIDGET.has(by) && !aliases.some(({ productId }) => isReported(sources, productId)) && !named.some((part) => part.by === by)) return [];
    if (by !== 'CUSTOM_FIELD') return [{ value: by, label: t(`analytics.dashboards.dimension.${by}`) }];
    const usedIds = named.flatMap((part) => (part.by === 'CUSTOM_FIELD' ? [part.fieldId] : []));
    const offered = fields.filter((field) => GROUPING_FIELDS.has(field.type) && (!field.archived || usedIds.includes(field.id)));
    const group = t('analytics.dashboards.editor.fields');
    return [
      ...offered.map((field) => ({ value: `CUSTOM_FIELD:${field.id}`, label: field.label, group })),
      ...usedIds.filter((id) => !offered.some((field) => field.id === id)).map((id) => ({ value: `CUSTOM_FIELD:${id}`, label: goneName(t), group })),
    ];
  });
}

/** What a card may be grouped by in that place: the time only first, and never what the other grouping is of. */
export function groupingChoices(card: DraftCard, index: 0 | 1, sources: DraftSources, t: Translate): DraftChoice[] {
  const own = card.groupings.filter((_, at) => at === index);
  const other = card.groupings.filter((_, at) => at !== index).map(partKey);
  const time = index === 0 ? STEPS.map((step) => ({ value: `TIME:${step}`, label: t(`analytics.dashboards.step.${step}`), group: t('analytics.dashboards.dimension.TIME') })) : [];
  return [...time, ...partChoices(card.measure, own, sources, t).filter(({ value }) => !other.includes(value))];
}

/** What a card may still be filtered by. */
export function filterDimensions(card: DraftCard, sources: DraftSources, t: Translate): DraftChoice[] {
  const used = card.filters.map(partKey);
  return partChoices(card.measure, [], sources, t).filter(({ value }) => !used.includes(value));
}
export function filterName(filter: ReportFilter, { fields }: DraftSources, t: Translate): string {
  if (filter.by !== 'CUSTOM_FIELD') return t(`analytics.dashboards.dimension.${filter.by}`);
  return fields.find(({ id }) => id === filter.fieldId)?.label ?? goneName(t);
}

/** Every value of a filter: what is in use, and what the filter already names though it is archived or gone, so that it can be taken out. */
export function filterValues(filter: ReportFilter, sources: DraftSources, t: Translate): DraftChoice[] {
  const { directory, fields, aliases, products, reported, meId } = sources;
  const chosen = new Set(filter.values);
  const none = OPTIONAL.has(filter.by) ? [{ value: NONE_VALUE, label: t(`analytics.dashboards.key.none.${filter.by}`) }] : [];
  const inUse = (items: ReadonlyArray<{ readonly id: string; readonly archived: boolean }>, nameOf: (id: string) => string | undefined): DraftChoice[] =>
    items.filter(({ id, archived }) => !archived || chosen.has(id)).map(({ id }) => ({ value: id, label: nameOf(id) ?? goneName(t) }));
  const sorted = (items: ReadonlyArray<{ readonly id: string; readonly name: string }>): DraftChoice[] => [...items].sort((a, b) => a.name.localeCompare(b.name)).map(({ id, name }) => ({ value: id, label: name }));
  const lookup = createLookup({ ...EMPTY_DIRECTORY, ...directory });
  /** What is of the products of the dashboard, and what the filter already names of one that left it. */
  const isOffered = (id: string, productId: string | undefined): boolean => isReported(sources, productId) || chosen.has(id);
  const teamName = ({ name, productId }: Team): string => {
    const product = reported === undefined ? undefined : products.find(({ id }) => id === productId)?.name;
    return product === undefined ? name : `${name} (${product})`;
  };

  const known = ((): DraftChoice[] => {
    const closed = CLOSED_SETS[filter.by];
    if (closed !== undefined) return closed.values.map((value) => ({ value, label: t(`${closed.words}.${value}`) }));
    switch (filter.by) {
      case 'STATUS':
        return inUse(directory.statuses, lookup.statusName);
      case 'TOPIC': {
        const path = (id: string): string | undefined => lookup.topicPath(id)?.join(t('common.pathSeparator'));
        const active = lookup.topicChoices().map(({ id }) => ({ value: id, label: path(id) ?? goneName(t) }));
        return [...active, ...directory.topics.filter(({ id, archived }) => archived && chosen.has(id)).map(({ id }) => ({ value: id, label: path(id) ?? goneName(t) }))];
      }
      case 'ASSIGNEE': {
        const people = directory.agents.filter(({ id, active }) => active || chosen.has(id));
        return [...people].sort((a, b) => Number(b.id === meId) - Number(a.id === meId) || a.displayName.localeCompare(b.displayName)).map(({ id, displayName }) => ({ value: id, label: displayName }));
      }
      case 'COMPANY':
        return sorted(directory.companies);
      case 'TAG':
        return inUse(directory.tags ?? [], (id) => directory.tags?.find((tag) => tag.id === id)?.name);
      case 'PRODUCT_GROUP':
        // The first choice of the reports is every ticket, which here is no filter at all.
        return groupChoices(aliases.filter(({ groupId, productId }) => isOffered(groupId, productId)), t).slice(1);
      case 'ALIAS':
        return aliases.filter(({ id, productId }) => isOffered(id, productId)).map((alias) => ({ value: alias.id, label: aliasName(alias, t) }));
      case 'TEAM':
        return sorted(directory.teams.filter(({ id, productId }) => isOffered(id, productId)).map((team) => ({ id: team.id, name: teamName(team) })));
      case 'PRODUCT':
        return sorted(products);
      case 'OWN_PRODUCT':
        return sorted(products.filter(({ id }) => isOffered(id, id)));
      case 'CUSTOM_FIELD': {
        const field = fields.find(({ id }) => id === filter.fieldId);
        if (field?.type === 'CHECKBOX') return ['true', 'false'].map((value) => ({ value, label: t(`analytics.dashboards.key.${value === 'true' ? 'yes' : 'no'}`) }));
        return (field?.options ?? []).map(({ value, label }) => ({ value, label }));
      }
      default:
        return [];
    }
  })();
  const gone = filter.values.filter((value): value is string => value !== null && !known.some((choice) => choice.value === value)).map((value) => ({ value, label: unknownName(filter, t) }));
  return [...none, ...known, ...gone];
}

export const newDraft = (): DashboardDraft => ({ name: '', productIds: [], periodDays: '30', minimumRole: 'SUPERVISOR', cards: [] });
/** The products of one of several; none when it is of one. */
export const productIdsOf = (dashboard: object): readonly string[] => ('productIds' in dashboard && Array.isArray(dashboard.productIds) ? (dashboard.productIds as string[]) : []);
export const draftOf = ({ name, periodDays, minimumRole, cards, ...rest }: Pick<ReportDashboard, 'name' | 'periodDays' | 'minimumRole' | 'cards'> & { readonly productIds?: readonly string[] }): DashboardDraft => ({
  name,
  productIds: productIdsOf(rest),
  periodDays: String(periodDays),
  minimumRole,
  cards: cards.map((card: ReportCard) => ({ ...card, key: card.id })),
});

/** The days a dashboard opens with, or undefined when what was typed is no whole number from 1 to 366. */
export function daysOf(typed: string): number | undefined {
  const days = Number(typed);
  return typed.trim() !== '' && Number.isInteger(days) && days >= 1 && days <= MAX_DAYS ? days : undefined;
}

/** What a card shows, as the API takes it: without its place, nor the id that only one that is saved has. */
export const definitionOf = ({ title, measure, hours, groupings, filters, shape }: DraftCard): ReportCardDefinition => ({ title: title.trim(), measure, hours, groupings, filters, shape });
/** The same to try it while it is written: a filter with no value yet is not one. */
export const triedOf = (card: DraftCard): ReportCardDefinition => ({ ...definitionOf(card), filters: card.filters.filter(({ values }) => values.length > 0) });
/** What its figures depend on, and nothing else: a new title, shape or place asks for none. */
export function computedBy(card: DraftCard, days: number | undefined, productIds: readonly string[] = []): string {
  const { measure, hours, groupings, filters } = triedOf(card);
  return JSON.stringify([productIds, days, measure, hours, groupings, filters]);
}
const cardOf = (card: DraftCard): ReportCardInput => ({ ...(card.id === undefined ? {} : { id: card.id }), ...definitionOf(card), place: card.place });
export const requestOf = ({ name, productIds, periodDays, minimumRole, cards }: DashboardDraft): CreateReportDashboardRequest | CreateOrganizationReportDashboardRequest => ({
  ...(productIds.length === 0 ? {} : { productIds: [...productIds] }),
  name: name.trim(),
  periodDays: Number(periodDays),
  minimumRole,
  cards: cards.map(cardOf),
});
export const sameDraft = (one: DashboardDraft, other: DashboardDraft): boolean => JSON.stringify(one) === JSON.stringify(other);
