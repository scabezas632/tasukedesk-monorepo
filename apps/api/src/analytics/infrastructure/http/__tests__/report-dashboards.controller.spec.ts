import { StandardSchemaSerializerInterceptor, StandardSchemaValidationPipe } from '@nestjs/common';
import type { CanActivate, ExecutionContext, INestApplication } from '@nestjs/common';
import { HttpAdapterHost, Reflector } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { problemDetailsSchema, reportCardResultSchema, reportCardTicketsSchema, reportDashboardListSchema, reportDashboardSchema } from '@tasuke/contracts';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { InMemoryReportDashboardRepository } from '../../../../../test/in-memory/in-memory-report-dashboard.repository.js';
import { InMemoryTicketDependencyFactStore } from '../../../../../test/in-memory/in-memory-ticket-dependency-fact.store.js';
import { InMemoryTicketStatusFactStore } from '../../../../../test/in-memory/in-memory-ticket-status-fact.store.js';
import { InMemoryUnitOfWork } from '../../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectOk } from '../../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { AgentActorRef } from '../../../../identity/application/actor-ref.assembler.js';
import { AuthenticationFailedError } from '../../../../identity/domain/identity.errors.js';
import { AGENT_ACTOR_KEY, AgentAuthGuard } from '../../../../identity/infrastructure/http/agent-auth.guard.js';
import { configureApp } from '../../../../configure-app.js';
import { DomainProblemException, ValidationProblemException } from '../../../../shared/infrastructure/http/problem-exceptions.js';
import { ProblemDetailsFilter } from '../../../../shared/infrastructure/http/problem-details.filter.js';
import type { ProductRole } from '../../../../shared/kernel/actor-ref.js';
import { BusinessCalendar } from '../../../../shared/kernel/business-calendar.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { None, Ok, Some } from '../../../../shared/kernel/result.js';
import { ListTicketsByIds } from '../../../../ticketing/application/list-tickets-by-ids.js';
import type { TicketListItem } from '../../../../ticketing/application/list-tickets.js';
import type { ReportCatalogReader } from '../../../application/ports/report-catalog.reader.js';
import type { ReportTicket } from '../../../application/ports/report-tickets.reader.js';
import { ReportCalculator } from '../../../application/report-calculator.js';
import { GetReportCardResult, ListReportCardTickets, PreviewReportCard } from '../../../application/report-card-results.js';
import { CreateReportDashboard, DeleteReportDashboard, UpdateReportDashboard } from '../../../application/report-dashboard-administration.js';
import { GetReportDashboard, ListReportDashboards } from '../../../application/report-dashboard-reading.js';
import { ReportDashboardPolicy } from '../../../application/report-dashboard.policy.js';
import { ReportDashboardsController } from '../report-dashboards.controller.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const [TOPIC, FIRST, SECOND, UNKNOWN] = ['00000000-0000-7000-8000-0000000000b1', '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000002', '00000000-0000-7000-8000-0000000000ff'];
const ROUTE = `/v1/products/${PRODUCT}/report-dashboards`;
const DECEMBER = 'from=2026-12-01&to=2026-12-31';

/** The real guard authenticates a token; this stand-in reads the role from `x-role`, and refuses a request without one the way the real one does. */
const guard: CanActivate = {
  canActivate(context: ExecutionContext): boolean {
    const incoming = context.switchToHttp().getRequest<{ headers: Record<string, string | undefined>; [AGENT_ACTOR_KEY]?: AgentActorRef }>();
    const role = incoming.headers['x-role'];
    if (role === undefined) throw new DomainProblemException(new AuthenticationFailedError('MISSING_CREDENTIALS'), { 'WWW-Authenticate': 'Bearer' });
    const memberships = role === 'NONE' ? [] : [{ productId: PRODUCT, role: role as ProductRole }];
    incoming[AGENT_ACTOR_KEY] = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-00000000ad01', tenantAdmin: false, memberships, teamIds: [] };
    return true;
  },
};

const ticket = (ticketId: string, topicId: string | null): ReportTicket => ({
  ticketId, topicId, createdAt: new Date('2026-12-10T12:00:00.000Z'), discarded: false, imported: false, statusId: null, statusCategory: 'OPEN', priority: 'NORMAL', assigneeId: null,
  companyId: null, source: 'WEB', tagIds: [], groupId: null, aliasId: null, options: new Map(), firstResponseAt: null, firstResponseClock: null, resolutionClock: null,
});
const row = (id: string): TicketListItem =>
  ({
    id, number: `TAS-${id.slice(-1)}`, productId: PRODUCT, ownerTeamId: TOPIC, assigneeId: null, statusId: TOPIC, statusCategory: 'OPEN', priority: 'NORMAL', topicId: null, source: 'WEB',
    contact: { contactId: TOPIC, displayName: 'A customer', companyId: null }, createdAt: new Date('2026-12-10T12:00:00.000Z'), lastMessageAt: new Date('2026-12-10T12:00:00.000Z'), messageCount: 1,
    subject: null, excerpt: 'Something', discard: null, sla: undefined, workflowVersion: 1, tagIds: [], companyTagIds: [],
  }) as unknown as TicketListItem;

const definition = { title: 'Created by topic', measure: 'TICKETS_CREATED', hours: null, groupings: [{ by: 'TOPIC' }], filters: [], shape: 'BARS' };
const byTopic = { ...definition, place: { x: 0, y: 0, w: 12, h: 8 } };
const content = { name: 'Support', periodDays: 30, minimumRole: 'AGENT', cards: [byTopic] };

/** ADR-0192 §9: the real routes, validation, Problem Details and response schemas, over the real use cases and stores in memory. */
describe('/v1/products/:productId/report-dashboards', () => {
  let app: INestApplication;
  let dashboards: InMemoryReportDashboardRepository;

  beforeAll(async () => {
    const clock = new FakeClock(new Date('2026-12-31T18:00:00.000Z'));
    const tickets = [ticket(FIRST, TOPIC), ticket(SECOND, null)];
    const none = () => Promise.resolve([]);
    const catalog: ReportCatalogReader = { namesOf: (_product, _by, ids) => Promise.resolve(new Map(ids.filter((id) => id === TOPIC).map((id) => [id, 'Billing']))), fieldOf: () => Promise.resolve(None) };
    dashboards = new InMemoryReportDashboardRepository();
    const deps = {
      dashboards,
      policy: new ReportDashboardPolicy(),
      catalog,
      calculator: new ReportCalculator({
        statuses: new InMemoryTicketStatusFactStore(),
        requests: new InMemoryTicketDependencyFactStore(),
        tickets: { createdBetween: () => Promise.resolve(tickets), ticketsOf: () => Promise.resolve(new Map()), importedOpenBetween: none },
        escalations: { openedBetween: none, closedBetween: none },
        catalog,
        calendars: { calendarOf: () => Promise.resolve(Some(expectOk(BusinessCalendar.defaultIn('America/Santiago')))) },
        clock,
      }),
      products: { namesOf: (ids: readonly string[]) => Promise.resolve(new Map(ids.map((id) => [id, 'A product']))) },
      unitOfWork: new InMemoryUnitOfWork(),
      contexts: new DefaultDomainContextFactory(clock, new FakeIdGenerator()),
    };
    const useCases = [ListReportDashboards, GetReportDashboard, CreateReportDashboard, UpdateReportDashboard, DeleteReportDashboard, GetReportCardResult, PreviewReportCard, ListReportCardTickets] as const;
    const module = await Test.createTestingModule({
      controllers: [ReportDashboardsController],
      providers: [
        ...useCases.map((UseCase) => ({ provide: UseCase, useValue: new UseCase(deps) })),
        // The second ticket is one the caller may not list.
        { provide: ListTicketsByIds, useValue: { execute: ({ ticketIds }: { readonly ticketIds: readonly string[] }) => Promise.resolve(Ok(ticketIds.filter((id) => id === FIRST).map(row))) } },
      ],
    })
      .overrideGuard(AgentAuthGuard)
      .useValue(guard)
      .compile();
    const nest = module.createNestApplication<NestExpressApplication>();
    configureApp(nest);
    // The ones `AppModule` provides.
    nest.useGlobalInterceptors(new StandardSchemaSerializerInterceptor(module.get(Reflector)));
    nest.useGlobalPipes(new StandardSchemaValidationPipe({ exceptionFactory: (issues) => new ValidationProblemException(issues) }));
    nest.useGlobalFilters(new ProblemDetailsFilter(module.get(HttpAdapterHost), 'https://desk.example.com/problems'));
    await nest.init();
    app = nest;
  });
  afterAll(async () => {
    await app.close();
  });
  beforeEach(async () => {
    for (const dashboard of await dashboards.listByProduct(PRODUCT)) {
      dashboard.delete(new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }));
      expectOk(await dashboards.save(dashboard));
    }
  });

  const call = (method: 'get' | 'post' | 'put' | 'delete', path = '', role = 'SUPERVISOR') => request(app.getHttpServer() as never)[method](`${ROUTE}${path}`).set('x-role', role);
  const create = async (body: object = content): Promise<{ id: string; version: number }> => (await call('post').send(body).expect(201)).body as { id: string; version: number };
  const codeOf = (response: { readonly body: unknown }): string | undefined => problemDetailsSchema.parse(response.body).code;

  it('creates a dashboard, lists it, reads it, saves it over the version that was read and deletes it', async () => {
    const { id, version } = await create();
    expect(version).toBe(1);
    expect(reportDashboardListSchema.parse((await call('get').expect(200)).body).items).toMatchObject([{ id, name: 'Support', cardCount: 1 }]);
    const read = reportDashboardSchema.parse((await call('get', `/${id}`).expect(200)).body);
    expect(read).toMatchObject({ ...content, id, version: 1, productId: PRODUCT, cards: [byTopic] });

    const edited = { ...content, name: 'Support desk', cards: [...read.cards, { ...byTopic, title: 'Another', place: { ...byTopic.place, x: 12 } }] };
    expect((await call('put', `/${id}`).send({ ...edited, expectedVersion: 1 }).expect(200)).body).toEqual({ version: 2 });
    expect(codeOf(await call('put', `/${id}`).send({ ...edited, name: 'Late', expectedVersion: 1 }).expect(409))).toBe('CONCURRENT_MODIFICATION');
    expect(reportDashboardSchema.parse((await call('get', `/${id}`).expect(200)).body)).toMatchObject({ name: 'Support desk', cards: [{ id: read.cards[0]?.id }, { title: 'Another' }] });

    await call('delete', `/${id}`).expect(204);
    expect(codeOf(await call('get', `/${id}`).expect(404))).toBe('REPORT_DASHBOARD_NOT_FOUND');
  });

  it('answers the figures of a card, and the tickets behind one of them as the list shows them', async () => {
    const { id } = await create();
    const cardId = reportDashboardSchema.parse((await call('get', `/${id}`)).body).cards[0]?.id ?? '';
    const result = reportCardResultSchema.parse((await call('get', `/${id}/cards/${cardId}/result?${DECEMBER}`, 'AGENT').expect(200)).body);
    expect(result).toMatchObject({ from: '2026-12-01', to: '2026-12-31', timeZone: 'America/Santiago', missing: [], figures: { total: { count: 2 }, overlaps: false } });
    expect(result.figures?.groups.map(({ keys, figures }) => [keys[0]?.kind, keys[0]?.name, figures.count])).toEqual(expect.arrayContaining([['VALUE', 'Billing', 1], ['NONE', null, 1]]));

    const group = result.figures?.groups.find(({ keys }) => keys[0]?.kind === 'VALUE')?.id ?? '';
    const tickets = `/${id}/cards/${cardId}/tickets?${DECEMBER}`;
    const ofGroup = reportCardTicketsSchema.parse((await call('get', `${tickets}&group=${encodeURIComponent(group)}`, 'AGENT').expect(200)).body);
    expect(ofGroup).toMatchObject({ items: [{ id: FIRST, number: 'TAS-1' }], total: 1, nextCursor: null });
    const all = reportCardTicketsSchema.parse((await call('get', tickets, 'AGENT').expect(200)).body);
    expect([all.items.length, all.total]).toEqual([1, 2]);
    expect(codeOf(await call('get', `${tickets}&cursor=broken`).expect(422))).toBe('INVALID_LIST_QUERY');
    expect(codeOf(await call('get', `/${id}/cards/${UNKNOWN}/result?${DECEMBER}`).expect(404))).toBe('REPORT_CARD_NOT_FOUND');
    expect(codeOf(await call('get', `/${id}/cards/not-an-id/tickets?${DECEMBER}`).expect(404))).toBe('REPORT_CARD_NOT_FOUND');
    expect(codeOf(await call('get', `/not-an-id/cards/${cardId}/result?${DECEMBER}`).expect(404))).toBe('REPORT_DASHBOARD_NOT_FOUND');
    expect(codeOf(await call('get', `/${id}/cards/${cardId}/result?from=2026-01-01&to=2027-06-01`).expect(422))).toBe('VALIDATION_FAILED');
  });

  it('tries a card without saving it, and says which part of one is wrong', async () => {
    const body = { from: '2026-12-01', to: '2026-12-31', card: definition };
    expect(reportCardResultSchema.parse((await call('post', '/preview').send(body).expect(200)).body).figures?.total).toEqual({ count: 2 });
    expect(await dashboards.countByProduct(PRODUCT)).toBe(0);
    const wrong = await call('post', '/preview').send({ ...body, card: { ...definition, shape: 'FIGURE' } }).expect(422);
    expect(wrong.body).toMatchObject({ code: 'INVALID_REPORT_CARD', field: 'shape', reason: 'NOT_FOR_GROUPINGS' });
  });

  it('lets only a supervisor or an admin write or try, and nobody without a role read', async () => {
    const { id } = await create({ ...content, minimumRole: 'SUPERVISOR' });
    for (const role of ['VIEWER', 'AGENT', 'NONE']) {
      for (const [method, path, body] of [
        ['post', '', content],
        ['post', '/preview', { from: '2026-12-01', to: '2026-12-31', card: definition }],
        ['put', `/${id}`, { ...content, expectedVersion: 1 }],
        ['delete', `/${id}`, undefined],
      ] as const) {
        expect(codeOf(await call(method, path, role).send(body).expect(403)), `${role} ${method} ${path}`).toBe('PRODUCT_ADMINISTRATION_NOT_ALLOWED');
      }
    }
    expect((await call('get', '', 'AGENT').expect(200)).body).toEqual({ items: [] });
    await call('get', `/${id}`, 'AGENT').expect(404);
    await call('get', '', 'NONE').expect(403);
    await request(app.getHttpServer() as never).get(ROUTE).expect(401);
  });
});
