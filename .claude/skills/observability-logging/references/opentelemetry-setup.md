# OpenTelemetry setup for apps/api

Packages (versions at time of writing; keep the `@opentelemetry/*` experimental packages on
the set that matches the installed `sdk-node`): `@opentelemetry/api` 1.9.x,
`@opentelemetry/sdk-node`, `@opentelemetry/instrumentation-http`,
`-express`, `-nestjs-core`, `-mongodb`, `-amqplib`, `-pino`,
`@opentelemetry/sdk-trace-base` (tests only).

## `instrumentation.ts`

Loaded before any application import. OTel 2.x removed the `Resource` class; with the
standard env variables below you rarely need to build a resource by hand, but when you do use
`resourceFromAttributes` / `defaultResource().merge(...)`.

```ts
// apps/api/src/instrumentation.ts
import { NodeSDK } from '@opentelemetry/sdk-node';
import { HttpInstrumentation } from '@opentelemetry/instrumentation-http';
import { ExpressInstrumentation } from '@opentelemetry/instrumentation-express';
import { NestInstrumentation } from '@opentelemetry/instrumentation-nestjs-core';
import { MongoDBInstrumentation } from '@opentelemetry/instrumentation-mongodb';
import { AmqplibInstrumentation } from '@opentelemetry/instrumentation-amqplib';
import { PinoInstrumentation } from '@opentelemetry/instrumentation-pino';

const sdk = new NodeSDK({
  // Exporters, sampler and resource come from OTEL_* environment variables.
  instrumentations: [
    new HttpInstrumentation({
      ignoreIncomingRequestHook: (req) => req.url?.startsWith('/health') ?? false,
    }),
    new ExpressInstrumentation(),
    new NestInstrumentation(),
    // Defaults on purpose: no query parameters/results on spans, no dbStatementSerializer.
    new MongoDBInstrumentation({ enhancedDatabaseReporting: false }),
    new AmqplibInstrumentation(),
    // Adds trace_id / span_id / trace_flags to pino lines inside a span (log correlation).
    new PinoInstrumentation(),
  ],
});

sdk.start();

process.once('SIGTERM', () => {
  sdk.shutdown().catch(() => undefined).finally(() => process.exit(0));
});
```

`NodeSDK` falls back to OTLP exporters configured through the standard environment variables;
`OTEL_SDK_DISABLED=true` turns it off (local dev, tests).

## Starting the process

```jsonc
// apps/api/package.json
{
  "scripts": {
    "start": "node --import ./dist/instrumentation.js dist/main.js",
    "start:esm": "node --experimental-loader=@opentelemetry/instrumentation/hook.mjs --import ./dist/instrumentation.js dist/main.js"
  }
}
```

- CommonJS app: `--import` (or `--require`) the compiled instrumentation file.
- ESM app (the NestJS 12 default): add the OTel ESM loader hook. The OTel docs flag this
  mechanism as experimental and expect a move to `module.register`; re-check on upgrades.
- In `nest start --watch` development use `OTEL_SDK_DISABLED=true` unless debugging traces.

## Environment

| Variable | Example | Purpose |
|---|---|---|
| `OTEL_SERVICE_NAME` | `tasuke-api` | service.name |
| `OTEL_RESOURCE_ATTRIBUTES` | `deployment.environment.name=prod,service.version=1.4.0` | extra resource attributes |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | `http://collector:4318` | OTLP target |
| `OTEL_TRACES_SAMPLER` | `parentbased_traceidratio` | sampling |
| `OTEL_TRACES_SAMPLER_ARG` | `0.1` | ratio |
| `OTEL_SDK_DISABLED` | `true` | disable the SDK |

## Manual spans (infrastructure only)

```ts
import { SpanStatusCode, trace } from '@opentelemetry/api';

const tracer = trace.getTracer('tasuke-api');

export async function inSpan<T>(name: string, attributes: Record<string, string>, fn: () => Promise<T>): Promise<T> {
  return tracer.startActiveSpan(name, { attributes }, async (span) => {
    try {
      return await fn();
    } catch (err) {
      // record only the sanitized shape; third-party messages may contain PII
      span.recordException({ name: err instanceof Error ? err.name : 'NonError' });
      span.setStatus({ code: SpanStatusCode.ERROR });
      throw err;
    } finally {
      span.end();
    }
  });
}

// usage in an adapter
await inSpan('outbox.publish', { 'event.type': event.type, 'event.id': event._id }, () => publish(event));
```

Attributes are ids and enums only (`ticket.id`, `product.id`, `actor.type`, `event.type`).

## Carrying trace context through the outbox and scheduler

The relay and the scheduler execute later, outside the original request. Store the W3C trace
context when the event/task is written and restore it when it is processed.

```ts
import { context, propagation } from '@opentelemetry/api';

export type TraceCarrier = Record<string, string>;

export function captureTraceContext(): TraceCarrier {
  const carrier: TraceCarrier = {};
  propagation.inject(context.active(), carrier); // { traceparent, tracestate? }
  return carrier;
}

export function runInTraceContext<T>(carrier: TraceCarrier | undefined, fn: () => Promise<T>): Promise<T> {
  return context.with(propagation.extract(context.active(), carrier ?? {}), fn);
}
```

- Repository `save()` writes `traceContext: captureTraceContext()` on each outbox document and
  scheduled task (see `outbox-inbox`).
- The relay calls `runInTraceContext(event.traceContext, () => inSpan('outbox.publish', ...))`
  and publishes with the carrier in message headers so the amqplib instrumentation and the
  consumer continue the trace.
- Consumers read the headers and create their processing span as a child (or a span link
  when the work is a batch).

## Metrics (OTel metrics API, low cardinality)

```ts
import { metrics } from '@opentelemetry/api';

const meter = metrics.getMeter('tasuke-api');
export const outboxPublished = meter.createCounter('tasuke.outbox.published', { description: 'Outbox events published' });
export const consumerDuration = meter.createHistogram('tasuke.consumer.duration', { unit: 'ms' });
// gauges for outbox pending count / oldest age use meter.createObservableGauge with a callback

outboxPublished.add(batch.length, { 'event.type': type }); // never ticket or contact ids as attributes
```

## Verifying

- Run with `OTEL_TRACES_EXPORTER=console` once locally to see spans, then check no span
  attribute or event contains customer data (the canary test automates this).
- A trace for `POST /tickets/:id/replies` should show HTTP, Nest route, Mongo spans; the
  later `outbox.publish` and consumer spans belong to the same trace via the stored carrier.
