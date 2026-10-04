# NestJS 12 patterns for Tasuke Desk

Examples assume an ESM app (`.js` suffix in relative imports omitted for readability; add
it with `nodenext`). Names are illustrative; the rules they illustrate are in `../SKILL.md`
and in `tasuke-architecture`.

## 1. Module wiring (`ticketing.module.ts`)

Application classes stay plain; the module builds them with factories.

```ts
// ticketing/ticketing.tokens.ts  (wiring only; never imported by domain/)
export const TICKET_REPOSITORY = Symbol('TicketRepository');
export const OUTBOUND_CUSTOMER_CHANNEL = Symbol('OutboundCustomerChannel');
```

```ts
// ticketing/ticketing.module.ts
import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { CLOCK, SharedModule } from '../shared/shared.module';
import { SchedulingModule, SCHEDULER } from '../scheduling/scheduling.module';

@Module({
  imports: [
    SharedModule, // exports CLOCK, ID_GENERATOR
    SchedulingModule, // exports SCHEDULER (a port)
    MongooseModule.forFeature([{ name: TicketDoc.name, schema: TicketSchema }]),
  ],
  controllers: [ReplyController],
  providers: [
    { provide: TICKET_REPOSITORY, useClass: MongoTicketRepository },
    {
      provide: ReplyToCustomer,
      useFactory: (tickets: TicketRepository, scheduler: Scheduler, clock: Clock) =>
        new ReplyToCustomer(tickets, new CanReplyToCustomerPolicy(), scheduler, clock),
      inject: [TICKET_REPOSITORY, SCHEDULER, CLOCK],
    },
  ],
  exports: [], // other contexts talk to us through events, not providers
})
export class TicketingModule {}
```

## 2. Application bootstrap

Global pipes, interceptors and filters are registered with `APP_*` providers inside
`AppModule`, so e2e tests that import `AppModule` get them for free.

```ts
// app.module.ts (excerpt)
import { APP_FILTER, APP_INTERCEPTOR, APP_PIPE } from '@nestjs/core';
import {
  StandardSchemaSerializerInterceptor,
  StandardSchemaValidationPipe,
} from '@nestjs/common';

@Module({
  imports: [ConfigModule.forRoot({ isGlobal: true, validationSchema: envSchema, load: [mongoConfig] }) /* ... */],
  providers: [
    { provide: APP_INTERCEPTOR, useClass: StandardSchemaSerializerInterceptor },
    { provide: APP_PIPE, useValue: new StandardSchemaValidationPipe({
        exceptionFactory: (issues) => new ValidationProblemException(issues), // Problem Details with errors[]
    }) },
    // One catch-all filter writes every error body as application/problem+json (errors-and-results).
    { provide: APP_FILTER, useClass: ProblemDetailsFilter },
  ],
})
export class AppModule {}
```

```ts
// main.ts
import { NestFactory } from '@nestjs/core';
import { Logger } from 'nestjs-pino';

export function configureApp(app: INestApplication): void {
  app.enableShutdownHooks();
  app.enableCors({ origin: (origin, cb) => cb(null, isAllowedProductOrigin(origin)) });
}

async function bootstrap() {
  // rawBody: signatures of Slack/Linear/email webhooks are computed over the exact bytes.
  const app = await NestFactory.create(AppModule, { bufferLogs: true, rawBody: true });
  app.useLogger(app.get(Logger));
  configureApp(app);
  await app.listen(app.get(ConfigService).getOrThrow<number>('PORT'));
}
await bootstrap();
```

OpenTelemetry must be started before this file runs (`node --import ./instrumentation.js`),
see `observability-logging`.

## 3. Controller, actor and schemas

```ts
// infrastructure/http/current-actor.decorator.ts
export const CurrentActor = createParamDecorator((_: unknown, ctx: ExecutionContext): ActorRef => {
  const request = ctx.switchToHttp().getRequest<{ actor?: ActorRef }>();
  if (!request.actor) throw new UnauthorizedException(); // a guard did not run: misconfiguration
  return request.actor;
});

// infrastructure/http/agent-endpoint.decorator.ts
export const AgentEndpoint = () => applyDecorators(UseGuards(AgentAuthGuard), ApiBearerAuth());
```

```ts
// infrastructure/http/reply.controller.ts
import { replyToCustomerBodySchema, replyAcceptedSchema, ticketIdSchema } from '@tasuke/contracts';

@Controller('tickets/:ticketId/replies')
export class ReplyController {
  constructor(private readonly replyToCustomer: ReplyToCustomer) {}

  @Post()
  @AgentEndpoint()
  @SerializeOptions({ schema: replyAcceptedSchema }) // response allowlist
  create(
    @Param('ticketId', { schema: ticketIdSchema }) ticketId: string,
    @Body({ schema: replyToCustomerBodySchema }) body: ReplyToCustomerBody,
    @CurrentActor() actor: ActorRef,
  ) {
    return orProblem(await this.replyToCustomer.execute({ actor, ticketId, ...body }));
  }
}
```

`create` is `async`. `ReplyToCustomerBody` is `z.infer<typeof replyToCustomerBodySchema>`.
Authorization (the actor must belong to the help desk team that owns the ticket) happens inside
`execute`, which returns `Err(ReplyNotAllowedError)`; `orProblem` turns an `Err` into the Problem
response and returns the `Ok` value otherwise.

## 4. Guard that only authenticates

```ts
@Injectable()
export class AgentAuthGuard implements CanActivate {
  constructor(@Inject(AGENT_ACTOR_RESOLVER) private readonly resolver: AgentActorResolver) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<{ headers: Record<string, string | undefined>; actor?: ActorRef }>();
    const token = bearerToken(request.headers.authorization);
    // Verifies signature/audience/expiry, then LOADS memberships, platformAdmin and teams from Tasuke Desk.
    const actor = await this.resolver.resolve(token); // throws on invalid, expired, unknown or inactive agent
    request.actor = actor;
    return true;
  }
}
```

The resolver is an adapter over the identity context; the guard never inspects roles.

## 5. Mapping errors to Problem Details

The mapping table, `orProblem`, the pure `toProblem()` conversion, the global filter, the
validation `exceptionFactory` and the contracts schemas are in
`errors-and-results/references/problem-details.md` (type-checked against Nest 12.1.2). Wiring only:

```ts
// infrastructure/http/domain-error-problems.ts: [class, status, stable English title]
export const DOMAIN_ERROR_PROBLEMS = [
  [ReplyNotAllowedError, HttpStatus.FORBIDDEN, 'Reply not allowed'],
  [InsufficientRoleError, HttpStatus.FORBIDDEN, 'Insufficient role'],
  [InvalidTransitionError, HttpStatus.CONFLICT, 'Invalid transition'],
  [ConcurrencyError, HttpStatus.CONFLICT, 'Concurrent modification'],
  [TicketNotFoundError, HttpStatus.NOT_FOUND, 'Ticket not found'],
] as const satisfies ReadonlyArray<readonly [DomainErrorClass, number, string]>;
```

Domain error messages must not contain customer PII: they become the Problem `detail` and reach
logs. Add a test that walks the table and one that fails if a `DomainError` subclass is missing.
Infrastructure may still throw a framework exception with a stable code, which the filter
renders with that `code`:
`throw new ForbiddenException('...', { errorCode: 'CROSS_ORIGIN_REJECTED' })`.

## 6. Typed configuration

```ts
// config/env.schema.ts  (apps/api only; not part of contracts)
import { z } from 'zod';

export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  MONGO_URI: z.string().startsWith('mongodb'),
  RABBITMQ_URL: z.string().startsWith('amqp'),
  SLACK_SIGNING_SECRET: z.string().min(1),
  PROBLEM_TYPE_BASE_URI: z.url(), // namespace of Problem Details `type` URIs (errors-and-results)
});

// config/mongo.config.ts
export const mongoConfig = registerAs('mongo', () => ({ uri: process.env.MONGO_URI! }));

// usage
constructor(@Inject(mongoConfig.KEY) private readonly mongo: ConfigType<typeof mongoConfig>) {}
```

If the Zod schema uses transforms/defaults, `ConfigModule` receives the validated values.
Do not export the schema to other packages: environment shape is an app concern.

## 7. Health checks (Terminus 12)

```ts
@Injectable()
export class OutboxLagIndicator {
  constructor(
    private readonly indicators: HealthIndicatorService,
    @Inject(OUTBOX_METRICS) private readonly metrics: OutboxMetrics,
  ) {}

  async isHealthy(key: string) {
    const indicator = this.indicators.check(key);
    const lagMs = await this.metrics.oldestPendingAgeMs();
    return lagMs > 30_000 ? indicator.down({ lagMs }) : indicator.up();
  }
}

@Controller('health')
export class HealthController {
  constructor(
    private readonly health: HealthCheckService,
    private readonly mongo: MongooseHealthIndicator,
    private readonly lag: OutboxLagIndicator,
  ) {}

  @Get('ready')
  @HealthCheck()
  ready() {
    return this.health.check([() => this.mongo.pingCheck('mongo'), () => this.lag.isHealthy('outbox')]);
  }

  @Get('live')
  live() {
    return { status: 'ok' };
  }
}
```

## 8. Infrastructure and e2e tests

```ts
describe('POST /tickets/:id/replies', () => {
  let app: INestApplication;
  const clock = new FakeClock();

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(CLOCK).useValue(clock)
      .overrideProvider(OUTBOUND_CUSTOMER_CHANNEL).useValue(new SpyOutboundChannel())
      .compile();
    app = moduleRef.createNestApplication({ rawBody: true });
    configureApp(app);
    await app.init();
  });
  afterAll(() => app.close());

  it('rejects a reply from a specialist team member with a REPLY_NOT_ALLOWED problem', async () => {
    await request(app.getHttpServer())
      .post(`/tickets/${ticketId}/replies`)
      .set('Authorization', `Bearer ${techAgentToken}`)
      .send({ body: 'hello' })
      .expect(403)
      .expect('Content-Type', /application\/problem\+json/)
      .expect(({ body }) => {
        expect(body).toMatchObject({ status: 403, code: 'REPLY_NOT_ALLOWED', instance: `/tickets/${ticketId}/replies` });
        expect(problemDetailsSchema.safeParse(body).success).toBe(true);
      });
  });
});
```

Vitest config sketch (community-sourced; Nest's docs only state that Vitest is the ESM default):

```ts
import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: { globals: true, root: './' },
  plugins: [swc.vite({ module: { type: 'es6' } })], // .swcrc: legacyDecorator + decoratorMetadata
});
```

## Doc sources

NestJS migration guide (11 to 12), validation (Standard Schema), configuration, exception
filters, Terminus, lifecycle events, raw body FAQ, serialization and testing pages on
docs.nestjs.com; `@nestjs/swagger` 12.0.0 release notes.
