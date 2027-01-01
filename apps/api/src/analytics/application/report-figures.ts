import type { ReportGrouping, ReportMeasureKind, ReportValue } from '../domain/report-card.js';
import type { ReportObservation, ReportSpan } from './report-observation.js';
import { sliceAt } from './report-time-slices.js';
import type { ReportTimeSlice } from './report-time-slices.js';

/** «Otros»: the groups a chart joins. */
export const OTHERS = Symbol('others');
export type ReportKey = ReportValue | typeof OTHERS;

export interface ReportFigures {
  /** The tickets, escalations or requests of the figure. */
  readonly count: number;
  /** Only of a time, in whole seconds; null when nothing was measured, which is not the same as zero. */
  readonly medianSeconds?: number | null;
  readonly averageSeconds?: number | null;
  /** All of it together: what the tickets of the figure add up to. */
  readonly totalSeconds?: number | null;
  /** Only of a target. The percentage has one decimal and is null when none could meet it. */
  readonly met?: number;
  readonly breached?: number;
  readonly percentage?: number | null;
}

export interface ReportGroup {
  /** One per grouping of the card, in its order. */
  readonly keys: readonly ReportKey[];
  readonly figures: ReportFigures;
}

export interface ReportFiguresInput {
  readonly observations: readonly ReportObservation[];
  readonly kind: ReportMeasureKind;
  readonly groupings: readonly ReportGrouping[];
  /** The slices of the time grouping; empty when the card has none. */
  readonly slices: readonly ReportTimeSlice[];
  /** The whole seconds of a span, in the hours the card asks for: the business ones, by the calendar of the product it was spent in. */
  readonly seconds: (start: Date, end: Date, productId?: string) => number;
  /** The most groups a chart draws, and the most series of its second grouping, before it joins the rest. */
  readonly chartGroups: number;
  readonly chartSeries: number;
  /** The most groups of the table. */
  readonly maxGroups: number;
}

export interface ReportFiguresComputed {
  readonly total: ReportFigures;
  /** The rows of the table. */
  readonly groups: readonly ReportGroup[];
  readonly groupsLeftOut: number;
  /** What the chart draws: the same groups, or the largest ones and `OTHERS`. */
  readonly chart: readonly ReportGroup[];
  /** Something is in more than one row, so the rows add up to more than the total. */
  readonly overlaps: boolean;
  /** The tickets behind a figure: of the group with this id (`groupIdOf`), or of the total without one. */
  readonly ticketsOf: (groupId?: string) => readonly string[];
}

interface Group {
  readonly keys: readonly ReportKey[];
  readonly observations: ReportObservation[];
}

/** A key as text, for a map. An id can never be read as «without» nor as «the rest». */
const textOf = (keys: readonly ReportKey[]): string => JSON.stringify(keys.map((key) => (key === OTHERS ? 0 : key)));
/** What a client gives back, unread, to ask for the tickets of a group. */
export const groupIdOf = textOf;

/** The spans of one subject without what they share. Two that only touch stay apart, so that each one keeps its own whole seconds (ADR-0114 §4). */
function mergedSpans(spans: readonly ReportSpan[]): ReportSpan[] {
  const merged: ReportSpan[] = [];
  for (const span of [...spans].sort((a, b) => a.start.getTime() - b.start.getTime())) {
    const last = merged.at(-1);
    if (last !== undefined && span.start < last.end) merged[merged.length - 1] = { ...last, end: span.end > last.end ? span.end : last.end };
    else merged.push(span);
  }
  return merged;
}

function durationsOf(observations: readonly ReportObservation[], seconds: ReportFiguresInput['seconds']): number[] {
  const spansOf = new Map<string, ReportSpan[]>();
  for (const { subjectId, span } of observations) {
    if (span === undefined) continue;
    const spans = spansOf.get(subjectId);
    if (spans === undefined) spansOf.set(subjectId, [span]);
    else spans.push(span);
  }
  return [...spansOf.values()].map((spans) => mergedSpans(spans).reduce((total, { start, end, productId }) => total + seconds(start, end, productId), 0)).sort((a, b) => a - b);
}

function medianOf(sorted: readonly number[]): number {
  const middle = sorted.length >> 1;
  const upper = sorted[middle] as number;
  return sorted.length % 2 === 1 ? upper : Math.floor(((sorted[middle - 1] as number) + upper) / 2);
}

const countOf = (observations: readonly ReportObservation[]): number => new Set(observations.map(({ subjectId }) => subjectId)).size;

function figuresOf(observations: readonly ReportObservation[], kind: ReportMeasureKind, seconds: ReportFiguresInput['seconds']): ReportFigures {
  if (kind === 'DURATION') {
    const durations = durationsOf(observations, seconds);
    if (durations.length === 0) return { count: 0, medianSeconds: null, averageSeconds: null, totalSeconds: null };
    const totalSeconds = durations.reduce((total, one) => total + one, 0);
    return { count: durations.length, medianSeconds: medianOf(durations), averageSeconds: Math.floor(totalSeconds / durations.length), totalSeconds };
  }
  if (kind === 'RATIO') {
    const met = countOf(observations.filter((observation) => observation.met === true));
    const breached = countOf(observations.filter((observation) => observation.met === false));
    const count = met + breached;
    return { count, met, breached, percentage: count === 0 ? null : Math.round((met / count) * 1000) / 10 };
  }
  return { count: countOf(observations) };
}

/** The figure a group is drawn by. */
const sizeOf = ({ count, medianSeconds }: ReportFigures): number => medianSeconds ?? count;

/** The values of one grouping by how many things have them, the most common first: the ones a chart keeps before it joins the rest. */
function mostCommon(observations: readonly ReportObservation[], valuesOf: (observation: ReportObservation) => readonly ReportKey[]): ReportKey[] {
  const subjectsOf = new Map<ReportKey, Set<string>>();
  for (const observation of observations) {
    for (const value of valuesOf(observation)) {
      const subjects = subjectsOf.get(value) ?? new Set();
      subjectsOf.set(value, subjects.add(observation.subjectId));
    }
  }
  return [...subjectsOf].sort(([a, one], [b, other]) => other.size - one.size || (textOf([a]) < textOf([b]) ? -1 : 1)).map(([value]) => value);
}

/**
 * The rows of the table, in the order they are read. One that is too long loses first its empty rows, which only fill the gaps of a time series, and then the smallest
 * groups, of two alike the oldest. Cut by position it would lose the last days of the period, which are the ones somebody looks for.
 */
function rowsOf(all: readonly ReportGroup[], most: number, inTime: boolean): Pick<ReportFiguresComputed, 'groups' | 'groupsLeftOut'> {
  if (all.length <= most) return { groups: all, groupsLeftOut: 0 };
  const filled = all.filter(({ figures }) => figures.count > 0);
  const largest = (inTime ? filled.toReversed() : [...filled]).sort((a, b) => sizeOf(b.figures) - sizeOf(a.figures));
  const kept = new Set(largest.slice(0, most));
  return { groups: filled.filter((group) => kept.has(group)), groupsLeftOut: filled.length - kept.size };
}

/** The groups of the observations, with every slice of time for each value of the other grouping, in the order they are read. */
function groupsOf(input: ReportFiguresInput, keysOf: readonly ((observation: ReportObservation) => readonly ReportKey[])[]): Group[] {
  const groups = new Map<string, Group>();
  const groupAt = (keys: readonly ReportKey[]): Group => {
    const text = textOf(keys);
    const known = groups.get(text);
    if (known !== undefined) return known;
    const created: Group = { keys, observations: [] };
    groups.set(text, created);
    return created;
  };
  for (const observation of input.observations) {
    const [first = [], second] = keysOf.map((valuesOf) => valuesOf(observation));
    for (const key of first) {
      if (second === undefined) groupAt([key]).observations.push(observation);
      else for (const other of second) groupAt([key, other]).observations.push(observation);
    }
  }
  if (input.groupings[0]?.by === 'TIME') {
    const series = new Map([...groups.values()].map(({ keys }) => [textOf(keys.slice(1)), keys.slice(1)]));
    if (keysOf.length === 1) series.set(textOf([]), []);
    for (const { key } of input.slices) for (const rest of series.values()) groupAt([key, ...rest]);
  }
  return [...groups.values()];
}

/**
 * ADR-0192: the figures of a card from what its measure saw. The total is computed from the observations, never by adding the rows: a ticket with two tags is in two
 * rows, a median cannot be added, and the open tickets of one cut are not more tickets than the ones of the cut before (their total is the last cut).
 */
export function figuresOfReport(input: ReportFiguresInput): ReportFiguresComputed {
  const { observations, kind, groupings, slices } = input;
  const measured = new Map<string, number>();
  // A span is measured in its group and in the total, and business hours are slow to count (ADR-0114, Open Question 6).
  const seconds: ReportFiguresInput['seconds'] = (start, end, productId) => {
    const key = `${productId ?? ''}-${String(start.getTime())}-${String(end.getTime())}`;
    const known = measured.get(key);
    if (known !== undefined) return known;
    const made = input.seconds(start, end, productId);
    measured.set(key, made);
    return made;
  };

  const plain = groupings.map((grouping) => (observation: ReportObservation): readonly ReportKey[] => {
    if (grouping.by !== 'TIME') return observation.values(grouping);
    const slice = sliceAt(slices, observation.at);
    return slice === undefined ? [] : [slice.key];
  });
  /** The same values, with the ones past the limit joined. A single one is drawn as itself: «the rest» would say less in the same space. */
  const joined = plain.map((valuesOf, index) => {
    if (groupings[index]?.by === 'TIME') return valuesOf;
    const values = mostCommon(observations, valuesOf);
    const limit = index === 0 ? input.chartGroups : input.chartSeries;
    if (values.length <= limit + 1) return valuesOf;
    const kept = new Set(values.slice(0, limit));
    return (observation: ReportObservation): readonly ReportKey[] => [...new Set(valuesOf(observation).map((value) => (kept.has(value) ? value : OTHERS)))];
  });

  const inTime = groupings[0]?.by === 'TIME';
  const orderOf = (groups: readonly ReportGroup[]): ReportGroup[] => {
    // By the first key as a whole, then by the second inside it: the bars of one topic stay together.
    const sizes = new Map<ReportKey, number>();
    for (const { keys, figures } of groups) sizes.set(keys[0] as ReportKey, Math.max(sizes.get(keys[0] as ReportKey) ?? 0, sizeOf(figures)));
    const last = (key: ReportKey | undefined): number => (key === OTHERS ? 1 : 0);
    const byText = (a: ReportKey, b: ReportKey): number => (textOf([a]) === textOf([b]) ? 0 : textOf([a]) < textOf([b]) ? -1 : 1);
    return [...groups].sort((a, b) => {
      const [firstA, secondA] = a.keys as [ReportKey, ReportKey?];
      const [firstB, secondB] = b.keys as [ReportKey, ReportKey?];
      if (inTime && firstA !== firstB) return byText(firstA, firstB);
      if (!inTime && firstA !== firstB) return last(firstA) - last(firstB) || (sizes.get(firstB) as number) - (sizes.get(firstA) as number) || byText(firstA, firstB);
      if (secondA === undefined || secondB === undefined) return 0;
      if (inTime) return last(secondA) - last(secondB) || byText(secondA, secondB);
      return last(secondA) - last(secondB) || sizeOf(b.figures) - sizeOf(a.figures) || byText(secondA, secondB);
    });
  };
  const measure = ({ keys, observations: own }: Group): ReportGroup => ({ keys, figures: figuresOf(own, kind, seconds) });

  const inTotal = kind === 'STOCK' && inTime ? observations.filter(({ at }) => sliceAt(slices, at) === slices.at(-1)) : observations;
  const total = figuresOf(inTotal, kind, seconds);
  const plainGroups = groupings.length === 0 ? [] : groupsOf(input, plain);
  const joinedGroups = groupings.length === 0 ? [] : groupsOf(input, joined);
  const all = orderOf(plainGroups.map(measure));

  return {
    total,
    ...rowsOf(all, input.maxGroups, inTime),
    chart: orderOf(joinedGroups.map(measure)),
    overlaps: kind !== 'STOCK' && all.length > 0 && all.reduce((sum, { figures }) => sum + figures.count, 0) > total.count,
    ticketsOf: (groupId) => {
      if (groupId === undefined) return [...new Set(inTotal.flatMap(({ ticketIds }) => ticketIds))];
      const group = [...plainGroups, ...joinedGroups].find(({ keys }) => textOf(keys) === groupId);
      return [...new Set(group?.observations.flatMap(({ ticketIds }) => ticketIds) ?? [])];
    },
  };
}
