---
name: observability-logging
description: Structured logging (Pino through nestjs-pino) and OpenTelemetry tracing/metrics for the Tasuke Desk NestJS API, with the privacy rules of golden rule 7 — no customer email/phone or message bodies in logs, spans or metrics, redaction as a backstop, ActorRef ids instead of PII, trace-id correlation across HTTP, outbox, RabbitMQ and the scheduler. Use this skill whenever you add or change a log line, configure the logger, redaction or OpenTelemetry, add a span or metric, handle and report errors, build an adapter/consumer/relay that must be observable, or review a change for data leakage in telemetry.
---

# Observability and logging

Logging and tracing are **infrastructure**. The domain never logs. Application code logs
only through a minimal `AppLogger` port (rare). Adapters, filters, consumers, the outbox relay
and the scheduler do the logging. Code samples:
[references/logging-module.md](references/logging-module.md) and
[references/opentelemetry-setup.md](references/opentelemetry-setup.md).

Versions: `pino` 10.x, `nestjs-pino` 5.x (peers Nest 11/12, pino 10, pino-http 11),
`@opentelemetry/api` 1.9.x, `@opentelemetry/sdk-node` 0.2xx (experimental-packages numbering;
core SDK is 2.x), `@opentelemetry/auto-instrumentations-node` 0.8x.

## The privacy rule (golden rule 7)

Integrations and **telemetry** receive minimal personal data. Logs, span attributes, span
events, exception messages and metric labels are all telemetry.

| Allowed (ids and facts) | Never (anywhere in telemetry) |
|---|---|
| `ticketId`, ticket number (`IBU-1042`), `messageId`, `escalationId`, `productId`, `teamId`/`ownerTeamId`, `statusCategory` | Customer or contact **email, phone, name**, company free text |
| `actor: { type, id }` where id is `agentId` / `contactId` / `apiKeyId` | Agent email or display name |
| Event id, event type, `correlationId`, `causationId`, `schemaVersion` | **Message bodies, subjects, canned-response text, attachment names/content** |
| Counts, sizes, durations, status codes, error `code` / `name` | Raw webhook, Slack, email or request/response bodies |
| Queue name, routing key, delivery attempt | `Authorization`, `Cookie`, session cookie, JWTs, API keys, signing secrets, OAuth tokens |
| HTTP method and **route template** (`/tickets/:id`) | URLs with query strings or emails/phones in paths |

Corollaries:

- **Redaction cannot protect free text.** `redact` works on keys, not on values inside a
  string. The only safe approach is to never put such data in the log object or message.
  Redaction is the backstop for mistakes, not the policy.
- **Errors can carry values.** MongoDB duplicate-key errors (`E11000`) include the offending
  key value (it may be an email or a message id); driver and HTTP-client errors may echo
  request data. Serialize errors through the whitelist in the logging module reference
  (`name`, `code`, `stack`, and for Mongo only `code` + `keyPattern`), never the raw message
  of third-party errors. Domain error messages must be PII-free by contract (see `nestjs`).
- **Slack/Linear/email adapters** log provider ids (Slack `ts`, channel id, Linear issue id,
  RFC Message-ID hash) never display names or addresses. Hash Message-IDs if they can contain
  an address.
- Debug logging is not an exception: no PII at `debug` or `trace` either.

## Log conventions

- Output is **JSON on stdout** (12-factor); the platform ships it. `pino-pretty` only for
  local development. No `console.*` anywhere (lint rule `no-console`).
- **Constant, event-style messages** (`msg: 'reply_scheduled'`, `'outbox_publish_failed'`) and
  data in fields. No string interpolation: it is unsearchable and the easiest way to leak.
- Standard fields on every line: `time` (ISO), `level`, `service`, `env`, `version`,
  `req.id` (HTTP) or `eventId`/`correlationId` (consumers), `trace_id`, `span_id`.
- Domain vocabulary in field names: `ticketId`, `escalationId`, `productId`, `actor.type`,
  `actor.id`. Never `email`, `phone`, `name`, `body`, `subject`, `text`, `token`.
- **Log once, at the boundary** that handles the error (the Problem Details exception filter,
  consumer, relay loop, Slack handler), with `err` and ids. Lower layers return `Err` or
  throw/wrap with `cause`; they do not also log.
- Expected business rejections (an `Err` such as `ReplyNotAllowedError`, validation failures) are
  `warn` or `info` with the error `code` and no `err`; unexpected failures (thrown) are `error`
  with the trace id. Do not page on 4xx.
- **Problem Details carry the correlation id.** Every error response includes `traceId` (the same
  `trace_id` as the log line, from the active span; omitted if none) so support can find the log.
  The Problem `detail` and `instance` follow the privacy rule: no PII, no query string, generic
  `detail` on 5xx (see `errors-and-results`).

| Level | Use | Production |
|---|---|---|
| `fatal` | Process cannot continue (cannot connect to Mongo at boot, invalid config) | Yes |
| `error` | Operation failed unexpectedly; needs attention (relay publish exhausted retries, consumer sent to DLQ) | Yes |
| `warn` | Anomaly or rejected input (signature invalid, unmapped Slack user, rate limit hit) | Yes |
| `info` | Business events worth auditing (`reply_delivered`, `escalation_redirected`, `outbox_batch_published`) | Yes |
| `debug` | Diagnostics (cache miss, query timing) | Off by default; temporary |
| `trace` | Very verbose | Never |

## Pino through nestjs-pino

- `LoggerModule.forRoot({ pinoHttp: {...} })` in the infrastructure root module; in `main.ts`
  `NestFactory.create(AppModule, { bufferLogs: true })` then `app.useLogger(app.get(Logger))`.
- Inject `PinoLogger` (`@InjectPinoLogger(Name)`) in adapters and call
  `logger.info({ ticketId, actorType }, 'reply_scheduled')` (object first, message second).
- **Replace the default request serializers**: pino-http logs request headers by default.
  Use a whitelist serializer (`id`, `method`, route template) and none for `res` beyond the
  status code. Strip query strings.
- Keep `redact` as the second line of defense with `remove: true` (list in the reference).
- Request id: accept an incoming `x-request-id` only if it matches a strict pattern and length,
  otherwise generate one (prevents log injection and cardinality blowups).
- Do not use `REQUEST` scope for logging context; `nestjs-pino` keeps the request logger in
  `AsyncLocalStorage`. For non-HTTP work (consumers, relay, scheduler) create a **child
  logger per message/task** with `eventId`, `correlationId`, `taskId`.
- Health/readiness routes are excluded from request logging (`autoLogging.ignore`).

## OpenTelemetry

- Start the SDK **before the app code**: a separate `instrumentation` file preloaded with
  `node --import ./dist/instrumentation.js dist/main.js` (for ESM apps also add
  `--experimental-loader=@opentelemetry/instrumentation/hook.mjs`; the OTel docs mark this
  loader as the supported-for-now route and say it will move to `module.register`).
- Configure with the standard environment variables (`OTEL_SERVICE_NAME`,
  `OTEL_EXPORTER_OTLP_ENDPOINT`, `OTEL_TRACES_SAMPLER`, `OTEL_SDK_DISABLED`); keep code
  config minimal. `Resource` is created with `resourceFromAttributes` (the `Resource` class
  was removed in SDK 2.x).
- Prefer an explicit instrumentation list over everything in `auto-instrumentations-node`:
  HTTP + the web framework in use, `nestjs-core`, MongoDB (or Mongoose), `amqplib`, `pino`.
  Disable `fs` and `dns`.
- **PII guardrails in instrumentation**: leave MongoDB `enhancedDatabaseReporting` at its
  default `false` and do **not** set `dbStatementSerializer`; do not capture HTTP headers or
  bodies as span attributes; keep PII out of URLs so `url.full` cannot leak it; do not enable
  `reportInput` in Zod. Review any `applyCustomAttributesOnSpan` hook against the table above.
- `@opentelemetry/instrumentation-pino` adds `trace_id`, `span_id`, `trace_flags` to every log
  line inside a span (log correlation). Optional "log sending" to an OTLP log exporter is off
  by default so logs are not ingested twice.
- Spans: `trace.getTracer('tasuke-api').startActiveSpan(name, fn)` in adapters and use cases'
  infrastructure decorators, never in the domain. Name spans after operations
  (`ReplyToCustomer.execute`, `outbox.publish`, `scheduler.claim`), set only id attributes
  (`ticket.id`, `product.id`, `actor.type`), `span.recordException(err)` only for sanitized
  errors, and always `span.end()` in `finally`.
- **Trace across async hops.** The outbox relay and scheduler run later, outside the request.
  Persist the W3C `traceparent` in the outbox event / scheduled task at write time and restore
  it when publishing/executing, so the consumer's trace continues the request's trace (or
  links to it). `@opentelemetry/instrumentation-amqplib` creates publish/consume spans;
  see `outbox-inbox` for the stored field. MongoDB instrumentation defaults to
  `requireParentSpan: true`, so background pollers create no spans unless they start a root
  span: start one per batch, not per poll.
- **Metrics** (OTel metrics API), low cardinality only (no ids as labels): outbox lag and
  pending count, scheduler lag, consumer processing duration and outcome, reply delivery
  latency, DLQ depth, SLA breaches by product, ignored inbound emails by reason (ADR-0024; the
  reason is the only label, never sender or subject). Ids belong in logs and traces.
- Sampling in production: parent-based ratio sampler via env; always keep error traces if the
  collector supports tail sampling.
- Health and readiness endpoints are not traced.

## Testing telemetry

1. **PII canary test (required for new adapters and the HTTP layer).** Run a real flow
   (e.g. `OpenTicket` then `ReplyToCustomer`) with a contact `canary-1@example.test`, phone
   `+0000000000` and body `CANARY-BODY`, capturing logs (pino writing to an in-memory
   stream) and spans (`InMemorySpanExporter`). Assert none of those strings appears in any
   log line, span attribute, span event or metric attribute.
2. Redaction config test: log an object containing every forbidden key and assert absence.
3. Error serializer test: a Mongo duplicate-key error logs `code` and `keyPattern` only.
4. Correlation test: a consumer processing an outbox event logs the same `correlationId` as
   the request that produced it.

## Checklist for a new log line or span

1. Is every field an id, a count or a fact from the table above?
2. Constant message, data in fields, right level, logged once at the boundary?
3. Does it include `trace_id` automatically (inside a span) and `eventId`/`req.id`?
4. Could `err` carry values from a third party? Use the error serializer.
5. Covered by the canary test?

## Doc sources

pino redaction and API docs; nestjs-pino README; OpenTelemetry JS getting-started, ESM
support and 2.x upgrade guide; OTel contrib READMEs for `instrumentation-pino` and
`instrumentation-mongodb`; NestJS 12 migration guide (logger changes).
