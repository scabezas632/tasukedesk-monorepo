import { safeLabels } from '../../src/shared/application/metrics.js';
import type { CounterMetric, GaugeMetric, GaugeRead, HistogramMetric, LabelValues, Metrics } from '../../src/shared/application/metrics.js';

const keyOf = (name: string, labels: Readonly<Record<string, string>>): string =>
  `${name}{${Object.entries(labels)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([label, value]) => `${label}=${value}`)
    .join(',')}}`;

/**
 * Remembers what was recorded, with the labels as they would be exposed (`safeLabels` applied, as the real adapter does): a test says which series moved and
 * by how much, and that no label carries what it must not.
 */
export class FakeMetrics implements Metrics {
  private readonly counts = new Map<string, number>();
  private readonly observations = new Map<string, number[]>();
  private readonly gauges = new Map<string, GaugeRead<string>>();

  increment<L extends string>(metric: CounterMetric<L>, labels: LabelValues<L>, by = 1): void {
    const key = keyOf(metric.name, safeLabels(metric, labels));
    this.counts.set(key, (this.counts.get(key) ?? 0) + by);
  }

  observe<L extends string>(metric: HistogramMetric<L>, value: number, labels: LabelValues<L>): void {
    const key = keyOf(metric.name, safeLabels(metric, labels));
    this.observations.set(key, [...(this.observations.get(key) ?? []), value]);
  }

  gauge<L extends string>(metric: GaugeMetric<L>, read: GaugeRead<L>): void {
    if (this.gauges.has(metric.name)) throw new Error(`The gauge ${metric.name} is registered twice`);
    this.gauges.set(metric.name, read);
  }

  /** The value of one counter series (0 when it never moved). */
  count<L extends string>(metric: CounterMetric<L>, labels: LabelValues<L>): number {
    return this.counts.get(keyOf(metric.name, safeLabels(metric, labels))) ?? 0;
  }

  /** The values observed in one histogram series. */
  observed<L extends string>(metric: HistogramMetric<L>, labels: LabelValues<L>): readonly number[] {
    return this.observations.get(keyOf(metric.name, safeLabels(metric, labels))) ?? [];
  }

  /** Every series key recorded so far (`name{label=value,...}`), counters and histograms. */
  seriesKeys(): readonly string[] {
    return [...this.counts.keys(), ...this.observations.keys()];
  }

  /** Reads a registered gauge as a scrape would, with its labels as they would be exposed. */
  async read<L extends string>(metric: GaugeMetric<L>): Promise<ReadonlyArray<{ readonly value: number; readonly labels: Record<string, string> }>> {
    const read = this.gauges.get(metric.name);
    if (read === undefined) throw new Error(`The gauge ${metric.name} is not registered`);
    return (await read()).map((reading) => ({ value: reading.value, labels: safeLabels(metric, reading.labels as LabelValues<L>) }));
  }

  hasGauge(metric: GaugeMetric<string>): boolean {
    return this.gauges.has(metric.name);
  }
}
