import { Global, Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import type { ConfigType } from '@nestjs/config';
import { NOOP_METRICS } from '../../application/metrics.js';
import type { Metrics } from '../../application/metrics.js';
import { NestAppLogger } from '../nest-app-logger.js';
import { metricsConfig } from './metrics.config.js';
import { MetricsLifecycle } from './metrics.lifecycle.js';
import { METRICS } from './metrics.tokens.js';
import { OtelMetrics } from './otel-metrics.js';

/**
 * The operational metrics (SP-14, docs/14): `METRICS` is the OpenTelemetry adapter where `METRICS_ENABLED` turns them on, the no-op otherwise. Global
 * because every context records through it; a provider that may be built without this module (a test of one module) injects it as optional and falls
 * back to `NOOP_METRICS`.
 */
@Global()
@Module({
  imports: [ConfigModule.forFeature(metricsConfig)],
  providers: [
    {
      provide: METRICS,
      useFactory: (config: ConfigType<typeof metricsConfig>): Metrics => (config.enabled ? new OtelMetrics(new NestAppLogger('Metrics')) : NOOP_METRICS),
      inject: [metricsConfig.KEY],
    },
    MetricsLifecycle,
  ],
  exports: [METRICS],
})
export class MetricsModule {}
