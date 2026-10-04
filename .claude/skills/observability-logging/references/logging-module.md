# Logging module: nestjs-pino + safe serializers

Everything here lives in `apps/api/src/shared/infrastructure/logging/` (or the platform
folder the team picks). The domain never imports it.

## Shared Pino options (used by HTTP and by background workers)

```ts
// logging/pino-options.ts
import { randomUUID } from 'node:crypto';
import type { LoggerOptions } from 'pino';
import pino from 'pino';
import { safeErrorSerializer } from './safe-error.serializer';

const REQUEST_ID = /^[A-Za-z0-9_-]{8,64}$/;

/** Backstop only. Free text inside string values can NOT be redacted; never log it. */
export const REDACT_PATHS = [
  // top level and one level deep (pino wildcards match a single segment; paths are case sensitive)
  'email', 'phone', 'name', 'body', 'subject', 'text', 'html',
  'password', 'token', 'accessToken', 'refreshToken', 'apiKey', 'secret',
  'authorization', 'cookie', 'set-cookie',
  '*.email', '*.phone', '*.name', '*.body', '*.subject', '*.text', '*.html',
  '*.password', '*.token', '*.accessToken', '*.refreshToken', '*.apiKey', '*.secret',
  '*.authorization', '*.cookie',
];

export interface LoggingEnv {
  level: string;
  nodeEnv: string;
  version: string;
}

export function buildPinoOptions(env: LoggingEnv): LoggerOptions {
  return {
    level: env.level,
    base: { service: 'tasuke-api', env: env.nodeEnv, version: env.version },
    timestamp: pino.stdTimeFunctions.isoTime,
    redact: { paths: REDACT_PATHS, remove: true },
    serializers: { err: safeErrorSerializer },
  };
}

export function requestIdFrom(incoming: unknown): string {
  return typeof incoming === 'string' && REQUEST_ID.test(incoming) ? incoming : randomUUID();
}
```

## HTTP logging (nestjs-pino)

```ts
// logging/logging.module.ts
import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { LoggerModule } from 'nestjs-pino';
import pino from 'pino';
import type { Request } from 'express'; // Express is the HTTP adapter (ADR-0022); stays in infrastructure

export const ROOT_LOGGER = Symbol('ROOT_LOGGER');

@Global()
@Module({
  imports: [
    LoggerModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        pinoHttp: {
          ...buildPinoOptions(loggingEnv(config)),
          genReqId: (req, res) => {
            const id = requestIdFrom(req.headers['x-request-id']);
            res.setHeader('x-request-id', id);
            return id;
          },
          // Whitelist serializers: pino-http would otherwise log all request headers.
          serializers: {
            err: safeErrorSerializer,
            req: (req: Request) => ({
              id: req.id,
              method: req.method,
              path: req.route?.path ?? req.url.split('?')[0], // route template, no query string
            }),
            res: (res: { statusCode: number }) => ({ statusCode: res.statusCode }),
          },
          autoLogging: { ignore: (req) => req.url?.startsWith('/health') ?? false },
        },
      }),
    }),
  ],
  providers: [
    {
      provide: ROOT_LOGGER, // for consumers, relay and scheduler (no HTTP request context)
      inject: [ConfigService],
      useFactory: (config: ConfigService) => pino(buildPinoOptions(loggingEnv(config))),
    },
  ],
  exports: [ROOT_LOGGER],
})
export class LoggingModule {}
```

`main.ts`: `NestFactory.create(AppModule, { bufferLogs: true })` then
`app.useLogger(app.get(Logger))` (`Logger` from `nestjs-pino`). For local pretty output add
`transport: { target: 'pino-pretty' }` only when `NODE_ENV !== 'production'`.

In tests, pass a stream to capture lines: `pinoHttp: [options, stream]` (nestjs-pino accepts a
`[options, stream]` tuple).

### Adding the actor to request logs

The guard (which authenticates and builds the `ActorRef`) enriches the request logger with
**ids only**:

```ts
this.pinoLogger.assign({ actor: { type: actor.type, id: actorId(actor) } });
```

`assign` (a `PinoLogger` feature) adds the fields to every later log line of the same
request, including lines logged through Nest's `Logger`.

## Safe error serializer

```ts
// logging/safe-error.serializer.ts
import { DomainError } from '../../domain/domain-error';

/** Stack frames only: `err.stack` starts with "Name: message", and messages can hold PII. */
function framesOnly(stack: string | undefined): string | undefined {
  return stack
    ?.split('\n')
    .filter((line) => line.trimStart().startsWith('at '))
    .join('\n');
}

export function safeErrorSerializer(err: unknown): Record<string, unknown> {
  if (!(err instanceof Error)) return { type: 'NonError' };

  const out: Record<string, unknown> = { type: err.name, stack: framesOnly(err.stack) };

  const { code, keyPattern } = err as { code?: unknown; keyPattern?: unknown };
  if (typeof code === 'string' || typeof code === 'number') out.code = code;
  // Mongo E11000: message and keyValue contain the duplicated value (may be an email). Keep the pattern.
  if (keyPattern && typeof keyPattern === 'object') out.keyPattern = keyPattern;

  // Domain error messages are PII-free by contract; third-party messages are not.
  if (err instanceof DomainError) out.message = err.message;

  if (err.cause) out.cause = safeErrorSerializer(err.cause);
  return out;
}
```

Extend the allowlist deliberately (for example a specific SDK error's status code), never by
switching to `pino.stdSerializers.err`.

## Logging from adapters and consumers

```ts
// HTTP-bound adapter
@Injectable()
export class SlackNotifier implements ChatNotifier {
  constructor(@InjectPinoLogger(SlackNotifier.name) private readonly logger: PinoLogger) {}

  async notify(n: ChatNotification): Promise<void> {
    try {
      const ts = await this.slack.post(n); // provider call
      this.logger.info({ ticketId: n.ticketId, channelId: n.channelId, slackTs: ts }, 'slack_notification_sent');
    } catch (err) {
      this.logger.error({ ticketId: n.ticketId, channelId: n.channelId, err }, 'slack_notification_failed');
      throw err; // the consumer decides retry vs DLQ; it does not log again
    }
  }
}

// Non-HTTP work: child logger per message carries the correlation fields
const log = this.rootLogger.child({ eventId, eventType, correlationId, causationId });
log.info({ attempt }, 'consumer_event_received');
```

`Slack` message text, display names and email never appear in these objects.

## Optional `AppLogger` port for application code

Use cases normally emit domain events instead of logging. If one must log (for example to
record a rejected-but-expected situation), inject a port so application code stays free of
Pino and Nest:

```ts
// application/ports/app-logger.ts
export type LogFields = Readonly<Record<string, string | number | boolean | null | undefined>>;
export interface AppLogger {
  info(event: string, fields?: LogFields): void;
  warn(event: string, fields?: LogFields): void;
  error(event: string, fields?: LogFields, err?: unknown): void;
}
```

The Pino adapter implements it; tests use a `FakeAppLogger` that records calls. The scalar-only
`LogFields` type blocks accidentally logging whole objects (a contact, a message), though it
cannot detect a PII string, which is why the canary test exists.

## PII canary test

```ts
it('never writes customer data to logs or spans', async () => {
  const lines: string[] = [];
  const stream = { write: (line: string) => void lines.push(line) };
  const spans = new InMemorySpanExporter(); // from @opentelemetry/sdk-trace-base, wired in the test app

  const app = await createTestApp({ logStream: stream, spanExporter: spans });
  await openTicketAsContact(app, {
    email: 'canary-1@example.test',
    phone: '+0000000000',
    subject: 'CANARY-SUBJECT',
    body: 'CANARY-BODY',
  });
  await replyAsHelpDeskAgent(app, { text: 'CANARY-REPLY' });
  await runOutboxRelayOnce(app);

  const everything = JSON.stringify([lines, spans.getFinishedSpans().map(spanToJson)]);
  for (const secret of ['canary-1@example.test', '+0000000000', 'CANARY-SUBJECT', 'CANARY-BODY', 'CANARY-REPLY']) {
    expect(everything).not.toContain(secret);
  }
});
```

Run it in the e2e suite with the real Nest app so a new log line in any adapter is covered
automatically (see `tdd-workflow`).

## Environment variables

| Variable | Dev | Prod | Notes |
|---|---|---|---|
| `LOG_LEVEL` | `debug` | `info` | `trace` is never used in prod |
| `SERVICE_VERSION` | `dev` | git SHA / release | Logged as `version` |
| `OTEL_SERVICE_NAME` | `tasuke-api` | `tasuke-api` | Standard OTel variable |
| `OTEL_SDK_DISABLED` | `true` | `false` | Standard OTel variable |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | local collector | collector URL | See `opentelemetry-setup.md` |
