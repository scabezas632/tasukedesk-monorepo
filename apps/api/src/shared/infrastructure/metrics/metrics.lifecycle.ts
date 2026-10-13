import { Inject, Injectable } from '@nestjs/common';
import type { OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import type { AppLogger } from '../../application/app-logger.js';
import type { Metrics } from '../../application/metrics.js';
import { NestAppLogger } from '../nest-app-logger.js';
import { metricsConfig } from './metrics.config.js';
import { startMetricsServer } from './metrics-server.js';
import type { MetricsServer } from './metrics-server.js';
import { METRICS } from './metrics.tokens.js';
import { OtelMetrics } from './otel-metrics.js';

/**
 * Opens the metrics server once every module registered its gauges (`METRICS_ENABLED`), and closes it with the meter provider when the app stops. A port
 * that cannot be opened fails the boot: an operator who turned the metrics on is told at once, not by a scraper that finds nothing.
 */
@Injectable()
export class MetricsLifecycle implements OnApplicationBootstrap, OnApplicationShutdown {
  private server: MetricsServer | undefined;
  private readonly logger: AppLogger = new NestAppLogger('Metrics');

  constructor(
    @Inject(METRICS) private readonly metrics: Metrics,
    @Inject(metricsConfig.KEY) private readonly config: ConfigType<typeof metricsConfig>,
  ) {}

  /** The port the metrics are served on; `undefined` while they are off. */
  get port(): number | undefined {
    return this.server?.port;
  }

  async onApplicationBootstrap(): Promise<void> {
    if (!(this.metrics instanceof OtelMetrics)) return;
    this.server = await startMetricsServer(this.metrics, { host: this.config.host, port: this.config.port });
    this.logger.info('metrics_server_listening', { port: this.server.port });
  }

  async onApplicationShutdown(): Promise<void> {
    await this.server?.close();
    this.server = undefined;
    if (this.metrics instanceof OtelMetrics) await this.metrics.shutdown();
  }
}
