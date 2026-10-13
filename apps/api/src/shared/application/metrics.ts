import type { Clock } from '../kernel/clock.js';
import { isTaskType } from './scheduler.js';

/**
 * What a label value may be. A value outside its rule is replaced with `other` before it reaches a series, so an id, an address or a free text can never
 * become a label (golden rule 7, observability-logging: ids belong in logs and traces, never in metrics), and the number of series stays bounded.
 * - `oneOf`: a closed set (an outcome, a reason, a status).
 * - `route`: an HTTP route template as the router declares it (`/v1/tickets/:ticketId`), or `unmatched`.
 * - `task-type`: a scheduler task type (`ticketing.deliver-reply`).
 */
export type LabelRule = { readonly oneOf: readonly string[] } | { readonly shape: 'route' | 'task-type' };

/** The value a label takes when what it was given is outside its rule. */
export const OTHER_LABEL_VALUE = 'other';
/** The route of a request no route matched (a 404): its path is never a label. */
export const UNMATCHED_ROUTE = 'unmatched';

export type LabelValues<L extends string> = { readonly [K in L]: string };
type LabelRules<L extends string> = { readonly [K in L]: LabelRule };

interface MetricDefinition<L extends string> {
  /** `tasuke_<area>_<what>[_<unit>]`; a counter ends in `_total`. */
  readonly name: string;
  /** What the series means, in one sentence (the `# HELP` line). */
  readonly help: string;
  readonly labels: LabelRules<L>;
}

export interface CounterMetric<L extends string = never> extends MetricDefinition<L> {
  readonly kind: 'counter';
}

export interface HistogramMetric<L extends string = never> extends MetricDefinition<L> {
  readonly kind: 'histogram';
  /** Upper bounds of the buckets, growing (seconds for a duration). */
  readonly buckets: readonly number[];
}

export interface GaugeMetric<L extends string = never> extends MetricDefinition<L> {
  readonly kind: 'gauge';
}

export interface GaugeReading<L extends string> {
  readonly value: number;
  readonly labels: LabelValues<L>;
}

/** What a gauge is worth now, read when the metrics are scraped. A gauge that costs a query wraps its read in `cachedRead`. */
export type GaugeRead<L extends string> = () => Promise<readonly GaugeReading<L>[]>;

/**
 * Application port of the operational metrics (SP-14, docs/14): counters, histograms and gauges by name, each with a fixed set of labels whose values are
 * checked against their rules (`safeLabels`). Framework-free: the adapter (OpenTelemetry, exposed in the Prometheus text format) or the no-op of an
 * installation without metrics implements it. Recording never throws and never waits.
 */
export interface Metrics {
  increment<L extends string>(metric: CounterMetric<L>, labels: LabelValues<L>, by?: number): void;
  observe<L extends string>(metric: HistogramMetric<L>, value: number, labels: LabelValues<L>): void;
  /** Registers how to read a gauge; once per metric. */
  gauge<L extends string>(metric: GaugeMetric<L>, read: GaugeRead<L>): void;
}

/** The metrics of an installation that does not expose them (`METRICS_ENABLED` off), and of the tests that do not look at them. */
export const NOOP_METRICS: Metrics = {
  increment: () => undefined,
  observe: () => undefined,
  gauge: () => undefined,
};

const METRIC_NAME = /^tasuke_[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/;
const LABEL_NAME = /^[a-z][a-z0-9_]*$/;
/** A route template: path segments of letters, digits and `-._:`; no query, no `@`, at most 100 characters. */
const ROUTE_TEMPLATE = /^\/[A-Za-z0-9\-._:/]{0,99}$/;

function assertDefinition(name: string, labels: Readonly<Record<string, LabelRule>>): void {
  if (!METRIC_NAME.test(name)) throw new RangeError(`A metric name is snake case under the tasuke_ prefix: ${name}`);
  for (const label of Object.keys(labels)) if (!LABEL_NAME.test(label)) throw new RangeError(`A label name is snake case: ${label}`);
}

export function counter<L extends string = never>(name: string, help: string, labels: LabelRules<L>): CounterMetric<L> {
  assertDefinition(name, labels);
  if (!name.endsWith('_total')) throw new RangeError(`A counter's name ends in _total: ${name}`);
  return { kind: 'counter', name, help, labels };
}

export function histogram<L extends string = never>(name: string, help: string, labels: LabelRules<L>, buckets: readonly number[]): HistogramMetric<L> {
  assertDefinition(name, labels);
  if (buckets.length === 0 || buckets.some((bound, index) => !Number.isFinite(bound) || (index > 0 && bound <= (buckets[index - 1] as number)))) {
    throw new RangeError(`The buckets of a histogram grow: ${name}`);
  }
  return { kind: 'histogram', name, help, labels, buckets };
}

export function gauge<L extends string = never>(name: string, help: string, labels: LabelRules<L>): GaugeMetric<L> {
  assertDefinition(name, labels);
  return { kind: 'gauge', name, help, labels };
}

function allowed(rule: LabelRule, value: string): boolean {
  if ('oneOf' in rule) return rule.oneOf.includes(value);
  if (rule.shape === 'task-type') return isTaskType(value);
  return value === UNMATCHED_ROUTE || ROUTE_TEMPLATE.test(value);
}

/** The labels of a series as they may be exposed: only the declared ones, each value within its rule or `other`. */
export function safeLabels<L extends string>(metric: { readonly labels: LabelRules<L> }, values: LabelValues<L>): Record<string, string> {
  const safe: Record<string, string> = {};
  for (const [label, rule] of Object.entries(metric.labels) as Array<[L, LabelRule]>) {
    const value = values[label];
    safe[label] = typeof value === 'string' && allowed(rule, value) ? value : OTHER_LABEL_VALUE;
  }
  return safe;
}

/**
 * A read that queries at most once per `ttlMs` (docs/14: 15 s for the gauges that cost a query): scrapes in between, and scrapes that arrive while a read is
 * running, get the same answer. A failed read is not kept: the next scrape tries again. Several gauges fed by one query share one cached read.
 *
 * A scrape waits on the read at most `timeoutMs` (`GAUGE_READ_MAX_MS` by default), then gets a `GaugeReadTimeoutError`. The abandoned read is not cancelled,
 * so it is never issued again while it runs: later scrapes wait on that same read (each within its own limit) instead of piling another one up on a
 * database that does not answer, and the scrape after it settles reads again.
 */
export function cachedRead<T>(read: () => Promise<T>, options: { readonly clock: Clock; readonly ttlMs: number; readonly timeoutMs?: number }): () => Promise<T> {
  let cached: { readonly at: number; readonly value: T } | undefined;
  let running: Promise<T> | undefined;
  return () => {
    const now = options.clock.now().getTime();
    if (cached !== undefined && now - cached.at < options.ttlMs) return Promise.resolve(cached.value);
    if (running === undefined) {
      running = read()
        .then((value) => {
          cached = { at: now, value };
          return value;
        })
        .finally(() => {
          running = undefined;
        });
    }
    return withTimeLimit(running, options.timeoutMs ?? GAUGE_READ_MAX_MS);
  };
}

/** A gauge read, or the read of one location, that did not settle within its time limit: abandoned, never awaited further. Its name is what a log line keeps. */
export class GaugeReadTimeoutError extends Error {
  override readonly name = 'GaugeReadTimeoutError';

  constructor(readonly limitMs: number) {
    super(`A gauge read did not settle within ${String(limitMs)} ms`);
  }
}

/** How a read is bounded in time: `work`, or a `GaugeReadTimeoutError` once `limitMs` pass without it settling (`withTimeLimit`). */
export type TimeLimit = <T>(work: Promise<T>, limitMs: number) => Promise<T>;

/** `work`, or a `GaugeReadTimeoutError` once `limitMs` pass without it settling. The timer never keeps the process alive. */
export function withTimeLimit<T>(work: Promise<T>, limitMs: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new GaugeReadTimeoutError(limitMs));
    }, limitMs);
    timer.unref();
    // The fault of the work is passed on as it is: the caller classifies it (name and safe code), never its text.
    void work.then(resolve, reject).finally(() => {
      clearTimeout(timer);
    });
  });
}

/** How long the gauges that cost a query keep their answer (docs/14). */
export const GAUGE_CACHE_MS = 15_000;
/** How long one gauge query may take before the database abandons it: a scrape never waits on a slow database. */
export const GAUGE_QUERY_MAX_MS = 2000;
/**
 * How long the read of one tenant location may take (its queries run together, each bounded by `GAUGE_QUERY_MAX_MS`): it also bounds a location whose
 * connection never answers, which `maxTimeMS` cannot. A location past it is left out, and not read again until that read settles; the others still give their reading.
 */
export const GAUGE_LOCATION_MAX_MS = 3000;
/** How long a whole gauge read may take before the scrape drops that gauge (longer than a location's limit, so a partial reading wins over none). */
export const GAUGE_READ_MAX_MS = 5000;
