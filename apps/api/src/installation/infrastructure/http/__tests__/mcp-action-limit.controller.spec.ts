import type { INestApplication } from '@nestjs/common';
import { VersioningType } from '@nestjs/common';
import type { CanActivate, ExecutionContext } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { InMemoryEventRecorder } from '../../../../../test/in-memory/in-memory-event-recorder.js';
import { InMemoryIntegrationSettings } from '../../../../../test/in-memory/in-memory-integration-settings.js';
import { InMemoryUnitOfWork } from '../../../../../test/in-memory/in-memory-unit-of-work.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { AGENT_ACTOR_KEY, AgentAuthGuard } from '../../../../identity/infrastructure/http/agent-auth.guard.js';
import type { AgentActorRef } from '../../../../identity/application/actor-ref.assembler.js';
import { AuthenticationFailedError } from '../../../../identity/domain/identity.errors.js';
import { DomainProblemException } from '../../../../shared/infrastructure/http/problem-exceptions.js';
import { ProblemDetailsFilter } from '../../../../shared/infrastructure/http/problem-details.filter.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { ConfigureMcpActionLimit, GetMcpActionLimit } from '../../../application/mcp-action-limit.js';
import { McpActionLimitController } from '../mcp-action-limit.controller.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000b1';
const ADMIN: AgentActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-00000000ad01', tenantAdmin: true, memberships: [], teamIds: [] };
const ACTORS: Record<string, AgentActorRef> = {
  admin: ADMIN,
  'product-admin': { ...ADMIN, agentId: '00000000-0000-7000-8000-00000000ad02', tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'PRODUCT_ADMIN' }] },
  agent: { ...ADMIN, agentId: '00000000-0000-7000-8000-00000000ad03', tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }] },
};

/** The real guard authenticates a token; here a stand-in reads the actor from `x-actor` and refuses a request without one, the way the real one refuses a missing credential. */
const guard: CanActivate = {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<{ headers: Record<string, string | undefined>; [AGENT_ACTOR_KEY]?: AgentActorRef }>();
    const actor = ACTORS[request.headers['x-actor'] ?? ''];
    if (actor === undefined) throw new DomainProblemException(new AuthenticationFailedError('MISSING_CREDENTIALS'), { 'WWW-Authenticate': 'Bearer' });
    request[AGENT_ACTOR_KEY] = actor;
    return true;
  },
};

/** ADR-0156 §10: the HTTP face of the action limit, with the real route, body validation, Problem Details and headers over the real use cases and an in-memory setting. */
describe('GET and PUT /v1/mcp-action-limit', () => {
  let app: INestApplication;
  let settings: InMemoryIntegrationSettings;
  let events: InMemoryEventRecorder;
  let clock: FakeClock;
  const server = () => request(app.getHttpServer() as never);
  const reader = { execute: (query: Parameters<GetMcpActionLimit['execute']>[0]) => new GetMcpActionLimit(settings).execute(query) };
  const writer = {
    execute: (command: Parameters<ConfigureMcpActionLimit['execute']>[0]) =>
      new ConfigureMcpActionLimit(settings, events, new InMemoryUnitOfWork(), new DefaultDomainContextFactory(clock, new FakeIdGenerator())).execute(command),
  };

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [McpActionLimitController],
      providers: [
        { provide: GetMcpActionLimit, useValue: reader },
        { provide: ConfigureMcpActionLimit, useValue: writer },
      ],
    })
      .overrideGuard(AgentAuthGuard)
      .useValue(guard)
      .compile();
    const nest = module.createNestApplication<NestExpressApplication>();
    nest.enableVersioning({ type: VersioningType.URI, prefix: 'v' });
    nest.useGlobalFilters(new ProblemDetailsFilter(module.get(HttpAdapterHost), 'https://desk.example.com/problems'));
    await nest.init();
    app = nest;
  });
  afterAll(() => app.close());
  beforeEach(() => {
    settings = new InMemoryIntegrationSettings();
    events = new InMemoryEventRecorder();
    clock = new FakeClock();
  });

  it.each([['GET'], ['PUT']])('refuses %s without credentials with a 401 Problem Details and a Bearer challenge', async (method) => {
    const answer = await (method === 'GET' ? server().get('/v1/mcp-action-limit') : server().put('/v1/mcp-action-limit').send({ perHour: 10 })).expect(401);
    expect(answer.headers['content-type']).toContain('application/problem+json');
    expect(answer.headers['www-authenticate']).toBe('Bearer');
    expect(settings.actionLimit).toBeUndefined();
  });

  it('reads 60 with a null updatedAt while it was never set, never cached', async () => {
    const answer = await server().get('/v1/mcp-action-limit').set('x-actor', 'admin').expect(200);
    expect(answer.body).toEqual({ perHour: 60, updatedAt: null });
    expect(answer.headers['cache-control']).toBe('no-store');
  });

  it('sets the limit and answers it with an ISO updatedAt, never cached, then reads it back', async () => {
    const put = await server().put('/v1/mcp-action-limit').set('x-actor', 'admin').send({ perHour: 120 }).expect(200);
    expect(put.body).toEqual({ perHour: 120, updatedAt: clock.now().toISOString() });
    expect(put.headers['cache-control']).toBe('no-store');
    expect(events.events).toHaveLength(1);

    const read = await server().get('/v1/mcp-action-limit').set('x-actor', 'product-admin').expect(200);
    expect(read.body).toEqual({ perHour: 120, updatedAt: clock.now().toISOString() });
    expect(read.body.updatedAt).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
  });

  it.each([[0], [501], [2.5], ['60'], [null]])('refuses %j with a 422 Problem Details, keeping and recording nothing', async (perHour) => {
    const answer = await server().put('/v1/mcp-action-limit').set('x-actor', 'admin').send({ perHour }).expect(422);
    expect(answer.headers['content-type']).toContain('application/problem+json');
    expect(answer.body).toMatchObject({ status: 422 });
    expect([settings.actionLimit, events.events]).toEqual([undefined, []]);
  });

  it('lets a product administrator read and never change it: 403 Problem Details, role before value', async () => {
    await server().get('/v1/mcp-action-limit').set('x-actor', 'product-admin').expect(200);
    const answer = await server().put('/v1/mcp-action-limit').set('x-actor', 'product-admin').send({ perHour: 120 }).expect(403);
    expect(answer.headers['content-type']).toContain('application/problem+json');
    expect(settings.actionLimit).toBeUndefined();
    await server().get('/v1/mcp-action-limit').set('x-actor', 'agent').expect(403);
  });
});
