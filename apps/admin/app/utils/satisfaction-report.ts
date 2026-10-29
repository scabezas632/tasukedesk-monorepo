import type {
  ProductsSatisfactionSurveyBreakdown200GroupsItem,
  ProductsSatisfactionSurveyBreakdownDimension,
  ProductsSatisfactionSurveyMetrics200LowRatingReasonsItem,
  ProductsSatisfactionSurveyMetrics200RatingDistributionItem,
  SatisfactionLowRatingReason,
  SatisfactionScale,
} from '@tasuke/sdk';
import type { Lookup } from './directory';
import { problemCode, problemFieldErrors } from './problem';

/** A period of the CSAT report as the agent picks it: two calendar days (`YYYY-MM-DD`, the value of a date input), both included. */
export interface ReportRange {
  readonly start: string;
  readonly end: string;
}

/** The period the API reads (ADR-0086 §7): ISO instants, `from` included and `to` excluded. */
export interface ReportPeriod {
  readonly from: string;
  readonly to: string;
}

export const DEFAULT_REPORT_DAYS = 30;

const pad = (value: number): string => String(value).padStart(2, '0');
const dayOf = (date: Date): string => `${String(date.getFullYear())}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

/** Local midnight of a calendar day, or undefined when the text is not a day that exists (`2026-02-30`). */
function midnightOf(day: string): Date | undefined {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (match === null) return undefined;
  const [year, month, date] = [Number(match[1]), Number(match[2]) - 1, Number(match[3])];
  const midnight = new Date(year, month, date);
  return midnight.getFullYear() === year && midnight.getMonth() === month && midnight.getDate() === date ? midnight : undefined;
}

/** The last 30 days in the agent's calendar, today included. */
export function defaultReportRange(today: Date): ReportRange {
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate() - (DEFAULT_REPORT_DAYS - 1));
  return { start: dayOf(start), end: dayOf(today) };
}

/**
 * The instants of a range of days in the agent's time zone: `from` is local midnight of the first day and `to` local midnight of the day AFTER the last one, so the last day is whole and
 * `to` stays exclusive like the API's. No period when a day is missing or the range runs backwards.
 */
export function reportPeriod(start: string, end: string): ReportPeriod | undefined {
  const first = midnightOf(start);
  const last = midnightOf(end);
  if (first === undefined || last === undefined || last < first) return undefined;
  const after = new Date(last.getFullYear(), last.getMonth(), last.getDate() + 1);
  return { from: first.toISOString(), to: after.toISOString() };
}

/**
 * Whether a failed read of the report is the API refusing a period longer than it reads (366 days, measured between the instants): a VALIDATION_FAILED whose
 * own check names `to`. A malformed instant names `to` too, with a format code, so it stays a plain failure.
 */
export function isPeriodTooLong(error: unknown): boolean {
  return problemCode(error) === 'VALIDATION_FAILED' && problemFieldErrors(error).some((entry) => entry.pointer === '#/to' && entry.code === 'custom');
}

/** The ratings of each scale, best first (the order of the settings page). */
const SCALE_RATINGS: Readonly<Record<SatisfactionScale, readonly number[]>> = {
  THUMBS: [1, 0],
  ONE_TO_THREE: [3, 2, 1],
  ONE_TO_FIVE: [5, 4, 3, 2, 1],
};
const SCALE_ORDER: readonly SatisfactionScale[] = ['THUMBS', 'ONE_TO_THREE', 'ONE_TO_FIVE'];

export interface ScaleDistribution {
  readonly scale: SatisfactionScale;
  readonly total: number;
  readonly ratings: readonly { readonly rating: number; readonly count: number; readonly percent: number }[];
}

/**
 * The answers of the period grouped by scale (a product may change its scale, so a period can hold more than one), every rating of the scale listed even when nobody gave it, each with its
 * share of that scale's answers for the width of its bar. A rating outside its scale has no bar, so it counts in no total either and the shares still add up.
 */
export function distributionByScale(buckets: readonly ProductsSatisfactionSurveyMetrics200RatingDistributionItem[]): ScaleDistribution[] {
  return SCALE_ORDER.flatMap((scale) => {
    const ofScale = buckets.filter((bucket) => bucket.scale === scale && SCALE_RATINGS[scale].includes(bucket.rating));
    const total = ofScale.reduce((sum, bucket) => sum + bucket.count, 0);
    if (total === 0) return [];
    const ratings = SCALE_RATINGS[scale].map((rating) => {
      const count = ofScale.filter((bucket) => bucket.rating === rating).reduce((sum, bucket) => sum + bucket.count, 0);
      return { rating, count, percent: Math.round((100 * count) / total) };
    });
    return [{ scale, total, ratings }];
  });
}

/** A low-rating reason of the report with the name it has now: `null` when the product's settings no longer have it. */
export interface NamedReason {
  readonly reasonId: string;
  readonly count: number;
  readonly name: string | null;
  readonly archived: boolean;
}

/**
 * ADR-0089 §2: the report counts reasons by id; their current name (and whether they are archived) comes from the product's survey settings, so a renamed reason
 * shows its new name for every rating. Keeps the report's order.
 */
export function namedReasons(counted: readonly ProductsSatisfactionSurveyMetrics200LowRatingReasonsItem[], settings: readonly SatisfactionLowRatingReason[]): NamedReason[] {
  const byId = new Map(settings.map((reason) => [reason.id, reason]));
  return counted.map(({ reasonId, count }) => {
    const reason = byId.get(reasonId);
    return { reasonId, count, name: reason?.text ?? null, archived: reason?.archived ?? false };
  });
}

export type BreakdownDimension = ProductsSatisfactionSurveyBreakdownDimension;

/**
 * The dimensions the breakdown is offered by. By agent only for who reaches SUPERVISOR in the product (the API refuses the others, user decision 2026-10-28), so the
 * selector never offers what would answer a refusal; the rest follow the report.
 */
export function breakdownDimensions(seesAssignee: boolean): BreakdownDimension[] {
  return seesAssignee ? ['ownerTeam', 'assignee', 'topic', 'channel'] : ['ownerTeam', 'topic', 'channel'];
}

const CHANNELS = ['EMAIL', 'WEB', 'API'] as const;
export type BreakdownChannel = (typeof CHANNELS)[number];
const isChannel = (key: string): key is BreakdownChannel => (CHANNELS as readonly string[]).includes(key);

/** What a group is called: a name, a channel (its copy is the page's), no key at all («Sin asignar», «Sin tema»...), or an id the directory cannot name (a dash). */
export type BreakdownLabel = { readonly kind: 'named'; readonly name: string } | { readonly kind: 'channel'; readonly code: BreakdownChannel } | { readonly kind: 'absent' } | { readonly kind: 'unknown' };

export type BreakdownRow = ProductsSatisfactionSurveyBreakdown200GroupsItem & { readonly label: BreakdownLabel };

const nameOf = (dimension: Exclude<BreakdownDimension, 'channel'>, lookup: Pick<Lookup, 'agentName' | 'teamName' | 'topicPath'>, key: string): string | undefined => {
  switch (dimension) {
    case 'assignee':
      return lookup.agentName(key);
    case 'ownerTeam':
      return lookup.teamName(key);
    case 'topic':
      return lookup.topicPath(key)?.join(' › ');
  }
};

/** The groups of the breakdown with their labels, in the API's order. The API answers ids only (ADR-0086 §8); names come from the product's directory, which every member reads. */
export function breakdownRows(groups: readonly ProductsSatisfactionSurveyBreakdown200GroupsItem[], dimension: BreakdownDimension, lookup: Pick<Lookup, 'agentName' | 'teamName' | 'topicPath'>): BreakdownRow[] {
  return groups.map((group) => {
    const { key } = group;
    let label: BreakdownLabel;
    if (key === null) label = { kind: 'absent' };
    else if (dimension === 'channel') label = isChannel(key) ? { kind: 'channel', code: key } : { kind: 'unknown' };
    else {
      const name = nameOf(dimension, lookup, key);
      label = name === undefined ? { kind: 'unknown' } : { kind: 'named', name };
    }
    return { ...group, label };
  });
}
