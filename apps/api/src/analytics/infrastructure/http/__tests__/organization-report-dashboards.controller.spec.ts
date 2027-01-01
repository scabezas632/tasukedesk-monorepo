import { StandardSchemaSerializerInterceptor, StandardSchemaValidationPipe } from '@nestjs/common';
import type { CanActivate, ExecutionContext, INestApplication } from '@nestjs/common';
import { HttpAdapterHost, Reflector } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { organizationReportDashboardListSchema, organizationReportDashboardSchema, problemDetailsSchema, reportCardResultSchema, reportCardTicketsSchema } from '@tasuke/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { InMemoryOrganizationReportDashboardRepository } from '../../../../../test/in-memory/in-memory-organization-report-dashboard.repository.js';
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
import { GetOrganizationReportCardResult, ListOrganizationReportCardTickets, PreviewOrganizationReportCard } from '../../../application/organization-report-card-results.js';
import { CreateOrganizationReportDashboard, DeleteOrganizationReportDashboard, UpdateOrganizationReportDashboard } from '../../../application/organization-report-dashboard-administration.js';
import { GetOrganizationReportDashboard, ListOrganizationReportDashboards } from '../../../application/organization-report-dashboard-reading.js';
import type { ReportCatalogReader } from '../../../application/ports/report-catalog.reader.js';
import type { ReportTicket } from '../../../application/ports/report-tickets.reader.js';
import { ReportCalculator } from '../../../application/report-calculator.js';
import { ReportDashboardPolicy } from '../../../application/report-dashboard.policy.js';
import { OrganizationReportDashboardsController } from '../organization-report-dashboards.controller.js';

const [SUPPORT, BILLING] = ['00000000-0000-7000-8000-0000000000aa', '00000000-0000-7000-8000-0000000000ab'];
const [TOPIC, FIRST, SECOND, UNKNOWN] = ['00000000-0000-7000-8000-0000000000b1', '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000002', '00000000-0000-7000-8000-0000000000ff'] as const;
const PRODUCT = SUPPORT;
const ROUTE = '/v1/report-dashboards';
const DECEMBER = 'from=2026-12-01&to=2026-12-31';

/** The real guard authenticates a token; this stand-in reads a role in each product from `x-roles` («support,billing»), and refuses a request without one the way the real one does. */
const guard: CanActivate = {
  canActivate(context: ExecutionContext): boolean {
    const incoming = context.switchToHttp().getRequest<{ headers: Record<string, string | undefined>; [AGENT_ACTOR_KEY]?: AgentActorRef }>();
    const roles = incoming.headers['x-roles'];
    if (roles === undefined) throw new DomainProblemException(new AuthenticationFailedError('MISSING_CREDENTIALS'), { 'WWW-Authenticate': 'Bearer' });
    const memberships = roles.split(',').flatMap((role, at) => (role === 'NONE' ? [] : [{ productId: [SUPPORT, BILLING][at] as string, role: role as ProductRole }]));
    incoming[AGENT_ACTOR_KEY] = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-00000000ad01', tenantAdmin: true, memberships, teamIds: [] };
    return true;
  },
};
const SUPERVISOR = 'SUPERVISOR,SUPERVISOR';
const [AGENT, HALF, NOBODY] = ['AGENT,AGENT', 'PRODUCT_ADMIN,NONE', 'NONE,NONE'];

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

const definition = { title: 'Created by product', measure: 'TICKETS_CREATED', hours: null, groupings: [{ by: 'OWN_PRODUCT' }], filters: [], shape: 'BARS' };
const byProduct = { ...definition, place: { x: 0, y: 0, w: 12, h: 8 } };
const content = { productIds: [SUPPORT, BILLING], name: 'Everything', periodDays: 30, minimumRole: 'AGENT', cards: [byProduct] };

/** ADR-0192 §8: the real routes, validation, Problem Details and response schemas, over the real use cases and stores in memory. */
describe('/v1/report-dashboards', () => {
  let app: INestApplication;
  let dashboards: InMemoryOrganizationReportDashboardRepository;

  beforeAll(async () => {
    const clock = new FakeClock(new Date('2026-12-31T18:00:00.000Z'));
    const none = () => Promise.resolve([]);
    const names = new Map([[SUPPORT, 'Support'], [BILLING, 'Billing']]);
    const catalog: ReportCatalogReader = {
      namesOf: (_products, _by, ids) => Promise.resolve(new Map(ids.flatMap((id) => (names.has(id) ? [[id, names.get(id) as string] as const] : [])))),
      fieldOf: () => Promise.resolve(None),
    };
    dashboards = new InMemoryOrganizationReportDashboardRepository();
    const deps = {
      dashboards,
      policy: new ReportDashboardPolicy(),
      catalog,
      calculator: new ReportCalculator({
        statuses: new InMemoryTicketStatusFactStore(),
        requests: new InMemoryTicketDependencyFactStore(),
        tickets: {
          createdBetween: (productId) => Promise.resolve([ticket(productId === SUPPORT ? FIRST : SECOND, null)]),
          ticketsOf: () => Promise.resolve(new Map()),
          importedOpenBetween: none,
        },
        escalations: { openedBetween: none, closedBetween: none },
        catalog,
        calendars: { calendarOf: () => Promise.resolve(Some(expectOk(BusinessCalendar.defaultIn('America/Santiago')))) },
        clock,
      }),
      products: { namesOf: (ids: readonly string[]) => Promise.resolve(new Map(ids.map((id) => [id, 'A product']))) },
      unitOfWork: new InMemoryUnitOfWork(),
      contexts: new DefaultDomainContextFactory(clock, new FakeIdGenerator()),
    };
    const useCases = [
      ListOrganizationReportDashboards, GetOrganizationReportDashboard, CreateOrganizationReportDashboard, UpdateOrganizationReportDashboard, DeleteOrganizationReportDashboard,
      GetOrganizationReportCardResult, PreviewOrganizationReportCard, ListOrganizationReportCardTickets,
    ] as const;
    const module = await Test.createTestingModule({
      controllers: [OrganizationReportDashboardsController],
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

  const call = (method: 'get' | 'post' | 'put' | 'delete', path = '', roles = SUPERVISOR) => request(app.getHttpServer() as never)[method](`${ROUTE}${path}`).set('x-roles', roles);
  const create = async (body: object = content): Promise<{ id: string; version: number }> => (await call('post').send(body).expect(201)).body as { id: string; version: number };
  const codeOf = (response: { readonly body: unknown }): string | undefined => problemDetailsSchema.parse(response.body).code;

  it('creates a dashboard, lists it, reads it, saves it over the version that was read and deletes it', async () => {
    const { id, version } = await create();
    expect(version).toBe(1);
    expect(organizationReportDashboardListSchema.parse((await call('get').expect(200)).body).items).toMatchObject([{ id, name: 'Everything', productIds: [SUPPORT, BILLING], cardCount: 1 }]);
    const read = organizationReportDashboardSchema.parse((await call('get', `/${id}`).expect(200)).body);
    expect(read).toMatchObject({ ...content, id, version: 1 });

    const edited = { ...content, productIds: [BILLING, SUPPORT], cards: read.cards };
    expect((await call('put', `/${id}`).send({ ...edited, expectedVersion: 1 }).expect(200)).body).toEqual({ version: 2 });
    expect(codeOf(await call('put', `/${id}`).send({ ...edited, name: 'Late', expectedVersion: 1 }).expect(409))).toBe('CONCURRENT_MODIFICATION');
    expect(organizationReportDashboardSchema.parse((await call('get', `/${id}`).expect(200)).body).productIds).toEqual([BILLING, SUPPORT]);

    await call('delete', `/${id}`).expect(204);
    expect(codeOf(await call('get', `/${id}`).expect(404))).toBe('REPORT_DASHBOARD_NOT_FOUND');
  });

  it('answers the figures of a card by product, and the tickets behind one of them as the list shows them', async () => {
    const { id } = await create();
    const cardId = organizationReportDashboardSchema.parse((await call('get', `/${id}`)).body).cards[0]?.id ?? '';
    const result = reportCardResultSchema.parse((await call('get', `/${id}/cards/${cardId}/result?${DECEMBER}`, AGENT).expect(200)).body);
    expect(result).toMatchObject({ timeZone: 'America/Santiago', groupings: [{ by: 'OWN_PRODUCT' }], missing: [], figures: { total: { count: 2 } } });
    expect(result.figures?.groups.map(({ keys, figures }) => [keys[0]?.name, figures.count])).toEqual(expect.arrayContaining([['Support', 1], ['Billing', 1]]));

    const group = result.figures?.groups.find(({ keys }) => keys[0]?.value === SUPPORT)?.id ?? '';
    const tickets = `/${id}/cards/${cardId}/tickets?${DECEMBER}`;
    expect(reportCardTicketsSchema.parse((await call('get', `${tickets}&group=${encodeURIComponent(group)}`, AGENT).expect(200)).body)).toMatchObject({ items: [{ id: FIRST }], total: 1 });
    const all = reportCardTicketsSchema.parse((await call('get', tickets, AGENT).expect(200)).body);
    expect([all.items.length, all.total]).toEqual([1, 2]);
    expect(codeOf(await call('get', `${tickets}&cursor=broken`).expect(422))).toBe('INVALID_LIST_QUERY');
    expect(codeOf(await call('get', `/${id}/cards/${UNKNOWN}/result?${DECEMBER}`).expect(404))).toBe('REPORT_CARD_NOT_FOUND');
    expect(codeOf(await call('get', `/not-an-id/cards/${cardId}/result?${DECEMBER}`).expect(404))).toBe('REPORT_DASHBOARD_NOT_FOUND');
    expect(codeOf(await call('get', `/${id}/cards/${cardId}/result?from=2026-01-01&to=2027-06-01`).expect(422))).toBe('VALIDATION_FAILED');
    await call('delete', `/${id}`).expect(204);
  });

  it('tries a card without saving it, and says which part is wrong', async () => {
    const body = { from: '2026-12-01', to: '2026-12-31', productIds: [SUPPORT, BILLING], card: definition };
    expect(reportCardResultSchema.parse((await call('post', '/preview').send(body).expect(200)).body).figures?.total).toEqual({ count: 2 });
    expect(await dashboards.count()).toBe(0);
    expect((await call('post', '/preview').send({ ...body, card: { ...definition, groupings: [{ by: 'TOPIC' }] } }).expect(422)).body).toMatchObject({ code: 'INVALID_REPORT_CARD', field: 'groupings', reason: 'NOT_FOR_MEASURE' });
    expect((await call('post').send({ ...content, productIds: [SUPPORT] }).expect(422)).body).toMatchObject({ code: 'INVALID_REPORT_DASHBOARD', field: 'productIds', reason: 'TOO_FEW' });
    expect(codeOf(await call('post').send({ ...content, productIds: ['support'] }).expect(422))).toBe('VALIDATION_FAILED');
  });

  it('lets only who supervises all of its products write or try, and tells nobody else that it exists', async () => {
    const { id } = await create();
    const writes = [
      ['post', '', content, 403],
      ['post', '/preview', { from: '2026-12-01', to: '2026-12-31', productIds: [SUPPORT, BILLING], card: definition }, 403],
      ['put', `/${id}`, { ...content, expectedVersion: 1 }, 404],
      ['delete', `/${id}`, undefined, 404],
    ] as const;
    for (const roles of [HALF, NOBODY]) {
      for (const [method, path, body, status] of writes) {
        const code = status === 403 ? 'PRODUCT_ADMINISTRATION_NOT_ALLOWED' : 'REPORT_DASHBOARD_NOT_FOUND';
        expect(codeOf(await call(method, path, roles).send(body).expect(status)), `${roles} ${method} ${path}`).toBe(code);
      }
      expect((await call('get', '', roles).expect(200)).body).toEqual({ items: [] });
      await call('get', `/${id}`, roles).expect(404);
    }
    // Whoever reads it learns that they may not change it.
    for (const [method, path, body] of writes) expect(codeOf(await call(method, path, AGENT).send(body).expect(403)), `${method} ${path}`).toBe('PRODUCT_ADMINISTRATION_NOT_ALLOWED');
    await request(app.getHttpServer() as never).get(ROUTE).expect(401);
  });
});
