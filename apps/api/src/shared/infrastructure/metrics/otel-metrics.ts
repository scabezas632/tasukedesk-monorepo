import type { Counter, Histogram, Meter } from '@opentelemetry/api';
import { PrometheusExporter, PrometheusSerializer } from '@opentelemetry/exporter-prometheus';
import { MeterProvider } from '@opentelemetry/sdk-metrics';
import type { AppLogger } from '../../application/app-logger.js';
import { GAUGE_READ_MAX_MS, safeLabels, withTimeLimit } from '../../application/metrics.js';
import type { CounterMetric, GaugeMetric, GaugeRead, HistogramMetric, LabelValues, Metrics } from '../../application/metrics.js';
import { classifyError } from '../safe-error-code.js';

/**
 * The `Metrics` port over the OpenTelemetry metrics SDK (observability-logging), read in the Prometheus text format by `exposition()`, which the metrics
 * server (`startMetricsServer`) serves on its own port. One meter provider per instance, never the global one: an app of a test never sees another's series.
 *
 * - Every label goes through `safeLabels` (golden rule 7): only the declared labels, each value within its rule or `other`.
 * - No resource attributes, scope labels or `target_info`: a series is its name and its labels, and the host name of a pod is the scraper's business.
 * - A gauge is read on every scrape; one whose read fails, or does not settle within `GAUGE_READ_MAX_MS` (`GaugeReadTimeoutError`), is left out of that scrape
 *   and logged with its name and the error's classification, never its text. So a scrape never waits longer than that on a gauge.
 */
export class OtelMetrics implements Metrics {
  private readonly reader = new PrometheusExporter({ preventServerStart: true });
  private readonly serializer = new PrometheusSerializer('', false, undefined, true, true);
  private readonly provider = new MeterProvider({ readers: [this.reader] });
  private readonly meter: Meter = this.provider.getMeter('tasuke-api');
  private readonly counters = new Map<string, Counter>();
  private readonly histograms = new Map<string, Histogram>();
  private readonly gauges = new Set<string>();

  constructor(private readonly logger: AppLogger) {}

  increment<L extends string>(metric: CounterMetric<L>, labels: LabelValues<L>, by = 1): void {
    let instrument = this.counters.get(metric.name);
    if (instrument === undefined) {
      instrument = this.meter.createCounter(metric.name, { description: metric.help });
      this.counters.set(metric.name, instrument);
    }
    instrument.add(by, safeLabels(metric, labels));
  }

  observe<L extends string>(metric: HistogramMetric<L>, value: number, labels: LabelValues<L>): void {
    let instrument = this.histograms.get(metric.name);
    if (instrument === undefined) {
      instrument = this.meter.createHistogram(metric.name, { description: metric.help, advice: { explicitBucketBoundaries: [...metric.buckets] } });
      this.histograms.set(metric.name, instrument);
    }
    instrument.record(value, safeLabels(metric, labels));
  }

  gauge<L extends string>(metric: GaugeMetric<L>, read: GaugeRead<L>): void {
    if (this.gauges.has(metric.name)) throw new Error(`The gauge ${metric.name} is registered twice`);
    this.gauges.add(metric.name);
    this.meter.createObservableGauge(metric.name, { description: metric.help }).addCallback(async (result) => {
      let readings: Awaited<ReturnType<GaugeRead<L>>>;
      try {
        readings = await withTimeLimit(read(), GAUGE_READ_MAX_MS);
      } catch (error) {
        const { name, code } = classifyError(error);
        this.logger.warn('metrics_gauge_failed', { metric: metric.name, error: name, ...(code !== undefined && { errorCode: code }) });
        return;
      }
      for (const reading of readings) result.observe(reading.value, safeLabels(metric, reading.labels));
    });
  }

  /** Every series now, in the Prometheus text exposition format. */
  async exposition(): Promise<string> {
    const { resourceMetrics, errors } = await this.reader.collect();
    if (errors.length > 0) this.logger.warn('metrics_collection_errors', { errors: errors.length });
    return this.serializer.serialize(resourceMetrics);
  }

  async shutdown(): Promise<void> {
    await this.provider.shutdown();
  }
}
