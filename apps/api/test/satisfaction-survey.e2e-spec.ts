import { randomBytes } from 'node:crypto';
import PostalMime from 'postal-mime';
import type { Connection } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ticketActivityPageSchema, satisfactionSurveyBreakdownSchema, satisfactionSurveyMetricsSchema, satisfactionSurveySettingsSchema, validationProblemDetailsSchema } from '@tasuke/contracts';
import { PollMailbox } from '../src/email/application/poll-mailbox.js';
import { STATUS_CATALOG_REPOSITORY } from '../src/products/products.tokens.js';
import type { StatusCatalogRepository } from '../src/products/domain/status-catalog.repository.js';
import { DIRECTORY_CONNECTION } from '../src/shared/infrastructure/persistence/persistence.tokens.js';
import { fromBinary, toBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import { ScheduledTaskStatus } from '../src/shared/infrastructure/scheduling/scheduled-task.schema.js';
import type { ScheduledTaskRunner } from '../src/shared/infrastructure/scheduling/scheduled-task-runner.js';
import { SCHEDULED_TASK_RUNNER } from '../src/shared/infrastructure/scheduling/scheduling.tokens.js';
import { SEND_SATISFACTION_SURVEY_TASK, sendSurveyDedupeKey } from '../src/satisfaction/application/send-survey-task.js';
import { AssignTicket } from '../src/ticketing/application/assign-ticket.js';
import { TransitionTicket } from '../src/ticketing/application/transition-ticket.js';
import { SECRET_EMAIL, SECRET_NAME } from './support/ticketing-world.js';
import { expectOk } from './support/result.js';
import type { ActorRef } from '../src/shared/kernel/actor-ref.js';
import { configurationWorld } from './support/configuration-world.js';
import { FakeGoogle } from './support/fake-google-server.js';
import { connectMailbox } from './support/mailbox-connection.js';
import { TEST_TENANT_ID } from './support/tenant.js';
import type { Headers } from './support/ticketing-world.js';

const SUPPORT = 'soporte@acme.example.com';
const TEMPLATE = 'Hola {{contact.firstName}}, califica: {{survey.link}}';
const HOUR_MS = 3_600_000;
const google = new FakeGoogle({ clientId: 'tasuke-client', clientSecret: 'tasuke-secret' });
await google.start();

const surveyTokenOf = (text: string): string => {
  const match = text.match(/\/v1\/public\/satisfaction-surveys\/([^?\s]+)/);
  const token = match?.[1];
  if (token === undefined) throw new Error('survey link missing from notice');
  return decodeURIComponent(token);
};

/**
 * ADR-0086 through the real app: schedule on SOLVED, send after the product delay, skip when suppressed, rate on the public page, cancel on reopen.
 */
describe('satisfaction survey through the app (ADR-0086)', () => {
  const world = configurationWorld({
    gmail: { oauth: { clientId: 'tasuke-client', clientSecret: 'tasuke-secret', redirectUri: 'https://desk.acme.example.com/mailboxes/callback' }, endpoints: google.endpoints() },
    secretSealing: { keyring: { activeKeyId: 'k1', keys: [{ id: 'k1', key: randomBytes(32) }] } },
    scheduler: { enabled: false },
    apiPublicUrl: 'https://api.desk.example.com',
  });
  const { w } = world;
  let admin: Headers;
  let support: string;
  let runner: ScheduledTaskRunner;
  let sequence = 0;

  afterAll(async () => {
    await google.stop();
  });

  beforeAll(() => {
    runner = w.app.get<ScheduledTaskRunner>(SCHEDULED_TASK_RUNNER);
  });

  beforeEach(async () => {
    sequence = 0;
    await Promise.all(
      [
        'support_mailboxes',
        'mailbox_connection_attempts',
        'mailbox_sync',
        'email_conversations',
        'email_sent_replies',
        'scheduled_tasks',
        'system_notices',
        'system_notice_quotas',
        'satisfaction_surveys',
        'csat_survey_facts',
        'ticket_activity',
      ].map((name) => w.connection.collection(name).deleteMany({})),
    );
    await w.app.get<Connection>(DIRECTORY_CONNECTION).collection('mailbox_addresses').deleteMany({});
    // Every test starts from the defaults (reportMinimumRole PRODUCT_ADMIN, no reasons): a test that changes them cannot leak into the next one.
    await w.connection.collection('products').updateMany({}, { $unset: { satisfactionSurvey: '' } });
    google.reset();
    admin = await world.productAdminOf(w.productA);
    support = await connectMailbox(w, admin, google, SUPPORT, w.productA);
    await w.as(w.http.put(`/v1/products/${w.productA}/satisfaction-survey`), admin)
      .send({
        enabled: true,
        delayHours: 1,
        frequencyCapDays: 0,
        scale: 'THUMBS',
        lowRatingReasons: [],
        lowRatingBellEnabled: false,
        template: TEMPLATE,
      })
      .expect(204);
  });

  const poll = () => w.app.get(PollMailbox).execute({ tenantId: TEST_TENANT_ID, mailboxId: support });
  const mail = (subject: string): string => {
    sequence += 1;
    return [
      `From: "${SECRET_NAME}" <${SECRET_EMAIL}>`,
      `To: ${SUPPORT}`,
      `Subject: ${subject}`,
      `Message-ID: <csat-${String(sequence)}@example.org>`,
      'Authentication-Results: mx.google.com; dkim=pass header.d=acme.example.com',
      'Content-Type: text/plain; charset=utf-8',
      '',
      'Necesito ayuda con mi pedido',
    ].join('\r\n');
  };
  const settle = async (): Promise<void> => {
    while ((await w.dispatcher.drain()) > 0);
  };
  const statuses = async () => {
    const catalog = (await w.app.get<StatusCatalogRepository>(STATUS_CATALOG_REPOSITORY).findByProduct(w.productA)).unwrap().toSnapshot();
    const of = (category: string, syncRole: string | null = null) => catalog.statuses.find((s) => s.category === category && s.syncRole === syncRole)?.id as string;
    return { IN_PROGRESS: of('OPEN', 'REOPEN'), SOLVED: of('SOLVED'), REOPEN: of('OPEN', 'REOPEN') };
  };
  const openEmailTicket = async (): Promise<string> => {
    google.deliver(SUPPORT, mail('Encuesta CSAT'));
    await poll();
    await settle();
    const ticket = await w.connection.collection('tickets').findOne({ productId: toBinary(w.productA) });
    return fromBinary(ticket?._id as never);
  };
  const adaActor = async (): Promise<ActorRef> => ({
    type: 'AGENT',
    tenantId: TEST_TENANT_ID,
    agentId: w.ada,
    tenantAdmin: false,
    memberships: [{ productId: w.productA, role: 'AGENT' }],
    teamIds: await w.teamIdsOf(w.ada),
  });
  const solve = async (ticketId: string): Promise<void> => {
    const status = await statuses();
    const actor = await adaActor();
    expectOk(await w.app.get(AssignTicket).execute({ actor, ticketId, assigneeId: w.ada }));
    for (const statusId of [status.IN_PROGRESS, status.SOLVED]) {
      await w.as(w.http.post(`/v1/tickets/${ticketId}/transitions`), w.agent(w.ada)).send({ statusId }).expect(200);
    }
    await settle();
  };
  const runDueSurveyTasks = async (): Promise<void> => {
    await w.connection.collection('scheduled_tasks').updateMany({ type: SEND_SATISFACTION_SURVEY_TASK, status: ScheduledTaskStatus.PENDING }, { $set: { runAt: w.clock.now() } });
    expect(await runner.runDue()).toBeGreaterThan(0);
    await settle();
  };
  const surveyNotices = async () => Promise.all(google.sent(SUPPORT).map((sent) => PostalMime.parse(sent.raw)));

  it('schedules send-survey on SOLVED, sends the notice when due, projects activity, and accepts a rating on the public page', async () => {
    const ticketId = await openEmailTicket();
    await solve(ticketId);

    const task = await w.connection.collection('scheduled_tasks').findOne({ type: SEND_SATISFACTION_SURVEY_TASK, status: ScheduledTaskStatus.PENDING });
    expect(task).toMatchObject({ payload: { ticketId, resolutionCycle: 1 } });
    expect((task?.['runAt'] as Date).getTime() - w.clock.now().getTime()).toBe(HOUR_MS);

    // runDueSurveyTasks makes the task due now: the app clock stays put, so the agent's access token minted at setup is still valid
    await runDueSurveyTasks();
    expect(await w.connection.collection('satisfaction_surveys').countDocuments({ ticketId: toBinary(ticketId) })).toBe(1);
    expect((await w.connection.collection('satisfaction_surveys').findOne({ ticketId: toBinary(ticketId) }))?.['sentAt']).toBeInstanceOf(Date);
    expect(await w.connection.collection('outbox').countDocuments({ type: 'satisfaction.survey-sent' })).toBe(1);

    const notices = await surveyNotices();
    expect(notices).toHaveLength(1);
    expect(notices[0]?.text).toContain('api.desk.example.com/v1/public/satisfaction-surveys/');
    expect(notices[0]?.text).not.toMatch(/jane@|Necesito ayuda/i);

    const activity = ticketActivityPageSchema.parse((await w.as(w.http.get(`/v1/tickets/${ticketId}/activity`), w.agent(w.ada)).expect(200)).body).items;
    expect(activity.some((line) => line.type === 'SATISFACTION_SURVEY_SENT')).toBe(true);

    const token = surveyTokenOf(notices[0]?.text ?? '');
    await w.http.get(`/v1/public/satisfaction-surveys/${encodeURIComponent(token)}`).expect(200);
    await w.http.post(`/v1/public/satisfaction-surveys/${encodeURIComponent(token)}`).send({ rating: 1 }).expect(303);
    await settle();

    expect(await w.connection.collection('outbox').countDocuments({ type: 'satisfaction.rated' })).toBe(1);
    const rated = await w.connection.collection('satisfaction_surveys').findOne({ ticketId: toBinary(ticketId) });
    expect(rated?.['rating']).toBe(1);
    const afterRating = ticketActivityPageSchema.parse((await w.as(w.http.get(`/v1/tickets/${ticketId}/activity`), w.agent(w.ada)).expect(200)).body).items;
    expect(afterRating.some((line) => line.type === 'SATISFACTION_RATED')).toBe(true);

    const sentAt = rated?.['sentAt'] as Date;
    const ratedAt = rated?.['ratedAt'] as Date;
    const metrics = satisfactionSurveyMetricsSchema.parse(
      (
        await w
          .as(
            w.http.get(
              `/v1/products/${w.productA}/satisfaction-survey/metrics?from=${encodeURIComponent(new Date(sentAt.getTime() - HOUR_MS).toISOString())}&to=${encodeURIComponent(new Date(ratedAt.getTime() + HOUR_MS).toISOString())}`,
            ),
            admin,
          )
          .expect(200)
      ).body,
    );
    expect(metrics.sentCount).toBe(1);
    expect(metrics.respondedCount).toBe(1);
    expect(metrics.csatPercent).toBe(100);
    // ADR-0089 §1: the report reads the projection of analytics, fed by the survey events.
    expect(await w.connection.collection('csat_survey_facts').findOne({ ticketId: toBinary(ticketId) })).toMatchObject({ rating: 1, scale: 'THUMBS', source: 'EMAIL', groupId: null, aliasId: null });
  });

  it('refuses a malformed or inverted metrics period (422) and an agent without a role in the product (403)', async () => {
    const metricsOf = (query: string) => `/v1/products/${w.productA}/satisfaction-survey/metrics?${query}`;
    const period = `from=${encodeURIComponent('2026-10-01T00:00:00Z')}&to=${encodeURIComponent('2026-10-01T00:00:00.500Z')}`;
    for (const query of ['from=yesterday&to=today', `from=${encodeURIComponent('2026-10-02T00:00:00.000Z')}&to=${encodeURIComponent('2026-10-01T00:00:00.000Z')}`, 'from=2026-10-01T00:00:00.000Z']) {
      expect(w.problem(await w.as(w.http.get(metricsOf(query)), w.agent(w.ada)).expect(422)).code).toBe('VALIDATION_FAILED');
    }
    const empty = satisfactionSurveyMetricsSchema.parse((await w.as(w.http.get(metricsOf(period)), admin).expect(200)).body);
    expect(empty).toMatchObject({ sentCount: 0, responseRatePercent: null, csatPercent: null });
    expect(w.problem(await w.as(w.http.get(metricsOf(period)), w.agent(w.bob)).expect(403)).code).toBe('PRODUCT_ADMINISTRATION_NOT_ALLOWED');
  });

  it('reads a metrics period of up to 366 days and one hour (one clock change) and refuses a longer one (422, on `to`)', async () => {
    const metricsOf = (to: string) => `/v1/products/${w.productA}/satisfaction-survey/metrics?from=${encodeURIComponent('2026-01-01T00:00:00.000Z')}&to=${encodeURIComponent(to)}`;
    await w.as(w.http.get(metricsOf('2027-01-02T01:00:00.000Z')), admin).expect(200);
    const refused = validationProblemDetailsSchema.parse((await w.as(w.http.get(metricsOf('2027-01-02T01:00:00.001Z')), admin).expect(422)).body);
    expect(refused.errors).toEqual([{ pointer: '#/to', detail: 'validation.period_too_long', code: 'custom' }]);
  });

  it('reads a breakdown period of up to 366 days and one hour and refuses a longer one (422, on `to`)', async () => {
    const breakdownOf = (to: string) =>
      `/v1/products/${w.productA}/satisfaction-survey/metrics/breakdown?from=${encodeURIComponent('2026-01-01T00:00:00.000Z')}&to=${encodeURIComponent(to)}&dimension=topic`;
    await w.as(w.http.get(breakdownOf('2027-01-02T01:00:00.000Z')), admin).expect(200);
    const refused = validationProblemDetailsSchema.parse((await w.as(w.http.get(breakdownOf('2027-01-02T01:00:00.001Z')), admin).expect(422)).body);
    expect(refused.errors).toEqual([{ pointer: '#/to', detail: 'validation.period_too_long', code: 'custom' }]);
  });

  it('shows the metrics to the roles that reach the reportMinimumRole of the product, never to a tenant admin without a role (ADR-0089 §3)', async () => {
    const metricsOf = `/v1/products/${w.productA}/satisfaction-survey/metrics?from=${encodeURIComponent('2026-10-01T00:00:00Z')}&to=${encodeURIComponent('2026-11-01T00:00:00Z')}`;
    const settingsOf = `/v1/products/${w.productA}/satisfaction-survey`;
    const configure = (reportMinimumRole?: string) =>
      w.as(w.http.put(settingsOf), admin).send({
        enabled: true,
        delayHours: 1,
        frequencyCapDays: 0,
        scale: 'THUMBS',
        lowRatingReasons: [],
        lowRatingBellEnabled: false,
        ...(reportMinimumRole === undefined ? {} : { reportMinimumRole }),
        template: TEMPLATE,
      });
    const forbidden = async (headers: Headers) => w.problem(await w.as(w.http.get(metricsOf), headers).expect(403)).code;

    expect(satisfactionSurveySettingsSchema.parse((await w.as(w.http.get(settingsOf), w.agent(w.ada)).expect(200)).body).reportMinimumRole).toBe('PRODUCT_ADMIN');
    expect(await forbidden(w.agent(w.ada))).toBe('PRODUCT_ADMINISTRATION_NOT_ALLOWED');
    expect(await forbidden(w.agent(w.sam))).toBe('PRODUCT_ADMINISTRATION_NOT_ALLOWED');
    expect(await forbidden(world.owner)).toBe('PRODUCT_ADMINISTRATION_NOT_ALLOWED');

    await configure('SUPERVISOR').expect(204);
    await w.as(w.http.get(metricsOf), w.agent(w.sam)).expect(200);
    expect(await forbidden(w.agent(w.ada))).toBe('PRODUCT_ADMINISTRATION_NOT_ALLOWED');

    await configure('AGENT').expect(204);
    await w.as(w.http.get(metricsOf), w.agent(w.ada)).expect(200);
    expect(await forbidden(w.agent(w.bob))).toBe('PRODUCT_ADMINISTRATION_NOT_ALLOWED');
    expect(await forbidden(world.owner)).toBe('PRODUCT_ADMINISTRATION_NOT_ALLOWED');

    await configure().expect(204);
    expect(satisfactionSurveySettingsSchema.parse((await w.as(w.http.get(settingsOf), admin).expect(200)).body).reportMinimumRole).toBe('AGENT');
    expect(w.problem(await configure('TENANT_ADMIN').expect(422)).code).toBe('VALIDATION_FAILED');
  });

  it('archives low-rating reasons instead of removing them, offers only the active ones and reports reasons by id (ADR-0089 §2)', async () => {
    const [slow, rude] = ['00000000-0000-7000-8000-0000000000d1', '00000000-0000-7000-8000-0000000000d2'];
    const settingsOf = `/v1/products/${w.productA}/satisfaction-survey`;
    const configure = (lowRatingReasons: readonly object[]) =>
      w.as(w.http.put(settingsOf), admin).send({ enabled: true, delayHours: 1, frequencyCapDays: 0, scale: 'THUMBS', lowRatingReasons, lowRatingBellEnabled: false, template: TEMPLATE });

    await configure([{ id: slow, text: 'Lento' }, { id: rude, text: 'Descortés' }]).expect(204);
    const refused = w.problem(await configure([{ id: slow, text: 'Lento' }]).expect(422));
    expect([refused.code, refused.field]).toEqual(['SATISFACTION_REASON_REMOVAL_NOT_ALLOWED', 'lowRatingReasons']);
    await configure([{ id: slow, text: 'Lento' }, { id: rude, text: 'Descortés', archived: true }]).expect(204);
    expect(satisfactionSurveySettingsSchema.parse((await w.as(w.http.get(settingsOf), w.agent(w.ada)).expect(200)).body).lowRatingReasons).toEqual([
      { id: slow, text: 'Lento', archived: false },
      { id: rude, text: 'Descortés', archived: true },
    ]);

    const ticketId = await openEmailTicket();
    await solve(ticketId);
    // runDueSurveyTasks makes the task due now: the app clock stays put, so the access tokens minted at setup stay valid
    await runDueSurveyTasks();
    const token = encodeURIComponent(surveyTokenOf((await surveyNotices())[0]?.text ?? ''));
    const page = (await w.http.get(`/v1/public/satisfaction-surveys/${token}?rating=0`).expect(200)).text;
    expect(page).toContain('Lento');
    expect(page).not.toContain('Descortés');
    await w.http.post(`/v1/public/satisfaction-surveys/${token}`).type('form').send({ rating: '0', reasonId: slow }).expect(303);
    await settle();

    const rated = await w.connection.collection('satisfaction_surveys').findOne({ ticketId: toBinary(ticketId) });
    const window = `from=${encodeURIComponent(new Date((rated?.['sentAt'] as Date).getTime() - HOUR_MS).toISOString())}&to=${encodeURIComponent(new Date((rated?.['ratedAt'] as Date).getTime() + HOUR_MS).toISOString())}`;
    const metrics = (await w.as(w.http.get(`/v1/products/${w.productA}/satisfaction-survey/metrics?${window}`), admin).expect(200)).body as { lowRatingReasons: unknown[] };
    expect(metrics.lowRatingReasons).toEqual([{ reasonId: slow, count: 1 }]);
  });

  it('breaks the report down by dimension from the projection, by assignee only for a SUPERVISOR or above, and refuses a bad dimension or period (422)', async () => {
    const [team, rated, unrated, late] = ['00000000-0000-7000-8000-0000000000f1', '00000000-0000-7000-8000-0000000000f2', '00000000-0000-7000-8000-0000000000f3', '00000000-0000-7000-8000-0000000000f4'];
    const fact = (surveyId: string, sentAt: string, overrides: Record<string, unknown>) => ({
      _id: toBinary(surveyId),
      tenantId: toBinary(TEST_TENANT_ID),
      productId: toBinary(w.productA),
      ticketId: toBinary(surveyId),
      resolutionCycle: 1,
      sentAt: new Date(sentAt),
      scale: 'THUMBS',
      source: 'EMAIL',
      assigneeId: toBinary(w.ada),
      ownerTeamId: toBinary(team),
      topicId: null,
      rating: null,
      ratedAt: null,
      reasonIds: [],
      ratingVersion: 0,
      ...overrides,
    });
    await w.connection.collection('csat_survey_facts').insertMany([
      fact(rated, '2026-10-05T00:00:00.000Z', { rating: 1, ratedAt: new Date('2026-10-06T00:00:00.000Z'), ratingVersion: 3 }),
      fact(unrated, '2026-10-07T00:00:00.000Z', { assigneeId: null, source: 'WEB' }),
      fact(late, '2026-11-01T00:00:00.000Z', {}),
    ] as never[]);
    const breakdownOf = (query: string) => `/v1/products/${w.productA}/satisfaction-survey/metrics/breakdown?${query}`;
    const period = `from=${encodeURIComponent('2026-10-01T00:00:00Z')}&to=${encodeURIComponent('2026-11-01T00:00:00Z')}`;

    const byAssignee = satisfactionSurveyBreakdownSchema.parse((await w.as(w.http.get(breakdownOf(`${period}&dimension=assignee`)), admin).expect(200)).body);
    expect(byAssignee).toEqual({
      from: '2026-10-01T00:00:00.000Z',
      to: '2026-11-01T00:00:00.000Z',
      dimension: 'assignee',
      groups: [
        { key: w.ada, sentCount: 1, respondedCount: 1, positiveCount: 1, csatPercent: 100, responseRatePercent: 100 },
        { key: null, sentCount: 1, respondedCount: 0, positiveCount: 0, csatPercent: null, responseRatePercent: 0 },
      ],
    });
    const byChannel = satisfactionSurveyBreakdownSchema.parse((await w.as(w.http.get(breakdownOf(`${period}&dimension=channel`)), admin).expect(200)).body);
    expect(byChannel.groups.map((group) => [group.key, group.sentCount])).toEqual([['EMAIL', 1], ['WEB', 1]]);

    await w.as(w.http.put(`/v1/products/${w.productA}/satisfaction-survey`), admin)
      .send({ enabled: true, delayHours: 1, frequencyCapDays: 0, scale: 'THUMBS', lowRatingReasons: [], lowRatingBellEnabled: false, reportMinimumRole: 'AGENT', template: TEMPLATE })
      .expect(204);
    expect(w.problem(await w.as(w.http.get(breakdownOf(`${period}&dimension=assignee`)), w.agent(w.ada)).expect(403)).code).toBe('PRODUCT_ADMINISTRATION_NOT_ALLOWED');
    const byTeam = satisfactionSurveyBreakdownSchema.parse((await w.as(w.http.get(breakdownOf(`${period}&dimension=ownerTeam`)), w.agent(w.ada)).expect(200)).body);
    expect(byTeam.groups).toEqual([{ key: team, sentCount: 2, respondedCount: 1, positiveCount: 1, csatPercent: 100, responseRatePercent: 50 }]);
    await w.as(w.http.get(breakdownOf(`${period}&dimension=assignee`)), w.agent(w.sam)).expect(200);
    expect(w.problem(await w.as(w.http.get(breakdownOf(`${period}&dimension=topic`)), w.agent(w.bob)).expect(403)).code).toBe('PRODUCT_ADMINISTRATION_NOT_ALLOWED');
    expect(w.problem(await w.as(w.http.get(breakdownOf(`${period}&dimension=topic`)), world.owner).expect(403)).code).toBe('PRODUCT_ADMINISTRATION_NOT_ALLOWED');

    const inverted = `from=${encodeURIComponent('2026-10-02T00:00:00.000Z')}&to=${encodeURIComponent('2026-10-01T00:00:00.000Z')}&dimension=topic`;
    for (const query of [`${period}&dimension=company`, period, inverted, 'from=yesterday&to=today&dimension=topic']) {
      expect(w.problem(await w.as(w.http.get(breakdownOf(query)), admin).expect(422)).code).toBe('VALIDATION_FAILED');
    }
  });

  it('filters the metrics and the breakdown by the group and the alias the tickets entered through, rows stored before groups in neither (ADR-0116 §15)', async () => {
    const [group, alias, otherAlias, inAlias, inGroup, legacy] = [
      '00000000-0000-7000-8000-0000000000e1',
      '00000000-0000-7000-8000-0000000000e2',
      '00000000-0000-7000-8000-0000000000e3',
      '00000000-0000-7000-8000-0000000000e4',
      '00000000-0000-7000-8000-0000000000e5',
      '00000000-0000-7000-8000-0000000000e6',
    ];
    const fact = (surveyId: string, entry: Record<string, unknown>) => ({
      _id: toBinary(surveyId),
      tenantId: toBinary(TEST_TENANT_ID),
      productId: toBinary(w.productA),
      ticketId: toBinary(surveyId),
      resolutionCycle: 1,
      sentAt: new Date('2026-10-05T00:00:00.000Z'),
      scale: 'THUMBS',
      source: 'WEB',
      assigneeId: null,
      ownerTeamId: toBinary(group),
      topicId: null,
      rating: null,
      ratedAt: null,
      reasonIds: [],
      ratingVersion: 0,
      ...entry,
    });
    await w.connection.collection('csat_survey_facts').insertMany([
      fact(inAlias, { groupId: toBinary(group), aliasId: toBinary(alias), rating: 1, ratedAt: new Date('2026-10-06T00:00:00.000Z'), ratingVersion: 3 }),
      fact(inGroup, { groupId: toBinary(group), aliasId: toBinary(otherAlias) }),
      fact(legacy, {}), // stored before groups: no such fields
    ] as never[]);
    const period = `from=${encodeURIComponent('2026-10-01T00:00:00Z')}&to=${encodeURIComponent('2026-11-01T00:00:00Z')}`;
    const sent = async (filter: string) =>
      satisfactionSurveyMetricsSchema.parse((await w.as(w.http.get(`/v1/products/${w.productA}/satisfaction-survey/metrics?${period}${filter}`), admin).expect(200)).body).sentCount;
    expect(await sent('')).toBe(3);
    expect(await sent(`&groupId=${group}`)).toBe(2);
    expect(await sent(`&aliasId=${alias}`)).toBe(1);
    expect(await sent(`&groupId=${group}&aliasId=${otherAlias}`)).toBe(1);
    const breakdown = satisfactionSurveyBreakdownSchema.parse(
      (await w.as(w.http.get(`/v1/products/${w.productA}/satisfaction-survey/metrics/breakdown?${period}&dimension=channel&groupId=${group}`), admin).expect(200)).body,
    );
    expect(breakdown.groups).toEqual([{ key: 'WEB', sentCount: 2, respondedCount: 1, positiveCount: 1, csatPercent: 100, responseRatePercent: 50 }]);
    for (const path of ['metrics', 'metrics/breakdown']) {
      const dimension = path === 'metrics' ? '' : '&dimension=channel';
      expect(w.problem(await w.as(w.http.get(`/v1/products/${w.productA}/satisfaction-survey/${path}?${period}${dimension}&groupId=Mesa`), admin).expect(422)).code).toBe('VALIDATION_FAILED');
    }
  });

  it('offers the optional reasons on the confirmation of a low rating, then saves the reasons and comment of the last POST (ADR-0086 §5)', async () => {
    const [slow, rude, gone] = ['00000000-0000-7000-8000-0000000000d1', '00000000-0000-7000-8000-0000000000d2', '00000000-0000-7000-8000-0000000000d3'];
    await w
      .as(w.http.put(`/v1/products/${w.productA}/satisfaction-survey`), admin)
      .send({
        enabled: true,
        delayHours: 1,
        frequencyCapDays: 0,
        scale: 'THUMBS',
        lowRatingReasons: [{ id: slow, text: 'Lento' }, { id: rude, text: 'Descortés' }, { id: gone, text: 'Archivado', archived: true }],
        lowRatingBellEnabled: false,
        template: TEMPLATE,
      })
      .expect(204);
    const ticketId = await openEmailTicket();
    await solve(ticketId);
    await runDueSurveyTasks();
    const page = `/v1/public/satisfaction-surveys/${encodeURIComponent(surveyTokenOf((await surveyNotices())[0]?.text ?? ''))}`;

    const confirmation = await w.http.post(page).type('form').send('rating=0&comment=Tardaron%20d%C3%ADas').expect(200);
    expect(confirmation.headers['content-type']).toContain('text/html');
    expect(confirmation.headers['cache-control']).toBe('no-store');
    expect(confirmation.text).toContain('Lento');
    expect(confirmation.text).toContain('Descortés');
    expect(confirmation.text).not.toContain('Archivado');
    expect(confirmation.text).toContain('Tardaron días</textarea>');
    expect(confirmation.text).not.toMatch(/jane@|Necesito ayuda/i);
    expect((await w.connection.collection('satisfaction_surveys').findOne({ ticketId: toBinary(ticketId) }))?.['rating']).toBe(0);

    await w.http.post(page).type('form').send(`rating=0&reasonsOffered=1&reasonId=${slow}&reasonId=${rude}&comment=Muy%20lento`).expect(303);
    const rated = await w.connection.collection('satisfaction_surveys').findOne({ ticketId: toBinary(ticketId) });
    const reasons = (rated?.['reasons'] as { id: never; text: string }[]).map((reason) => ({ id: fromBinary(reason.id), text: reason.text }));
    expect(reasons).toEqual([{ id: slow, text: 'Lento' }, { id: rude, text: 'Descortés' }]);
    expect((rated?.['pii'] as { comment: string | null }).comment).toBe('Muy lento');
    await settle();
    // Each history line keeps to its own rating: the first one's state was replaced before its line was written, so it shows no reasons nor comment.
    const lines = ticketActivityPageSchema
      .parse((await w.as(w.http.get(`/v1/tickets/${ticketId}/activity`), w.agent(w.ada)).expect(200)).body)
      .items.flatMap((line) => (line.type === 'SATISFACTION_RATED' ? [{ reasonTexts: line.reasonTexts, comment: line.comment }] : []));
    expect(lines).toEqual([
      { reasonTexts: ['Lento', 'Descortés'], comment: 'Muy lento' },
      { reasonTexts: [], comment: null },
    ]);
    // Reasons already offered: a low rating without any is thanked, not asked again.
    await w.http.post(page).type('form').send('rating=0&reasonsOffered=1&comment=').expect(303);
  });

  it('answers 200 to a POST that shows the page again (a refused rating, an expired survey) and 303 only to a recorded rating', async () => {
    const ticketId = await openEmailTicket();
    await solve(ticketId);
    await runDueSurveyTasks();
    const page = `/v1/public/satisfaction-surveys/${encodeURIComponent(surveyTokenOf((await surveyNotices())[0]?.text ?? ''))}`;

    // A THUMBS survey takes 0 or 1: 7 is refused and the form comes back with its error, nothing created.
    const refused = await w.http.post(page).set('Accept-Language', 'en').type('form').send('rating=7').expect(200);
    expect(refused.headers['content-type']).toContain('text/html');
    expect(refused.headers['cache-control']).toBe('no-store');
    expect(refused.headers['location']).toBeUndefined();
    expect(refused.text).toContain('Choose a valid rating.');
    expect((await w.connection.collection('satisfaction_surveys').findOne({ ticketId: toBinary(ticketId) }))?.['rating']).toBeNull();

    const recorded = await w.http.post(page).type('form').send('rating=1').expect(303);
    expect(new URL(recorded.headers['location'] as string, `https://desk.example.com${page}`).pathname).toBe(page); // relative to the page (ADR-0145 §9)
    expect(recorded.headers['location']).toMatch(/\?thanks=1$/);

    // The link is still signed, but the survey closed: the page says so with a 200, never a redirect.
    await w.connection.collection('satisfaction_surveys').updateOne({ ticketId: toBinary(ticketId) }, { $set: { expiresAt: new Date(w.clock.now().getTime() - HOUR_MS) } });
    const expired = await w.http.post(page).set('Accept-Language', 'en').type('form').send('rating=0').expect(200);
    expect(expired.headers['location']).toBeUndefined();
    expect(expired.text).toContain('This survey no longer accepts responses');
    expect((await w.connection.collection('satisfaction_surveys').findOne({ ticketId: toBinary(ticketId) }))?.['rating']).toBe(1);
  });

  it('tells the assignee of a low rating once, though sending the reasons and refreshing re-rate the survey (ADR-0086 §7)', async () => {
    const slow = '00000000-0000-7000-8000-0000000000d1';
    await w
      .as(w.http.put(`/v1/products/${w.productA}/satisfaction-survey`), admin)
      .send({ enabled: true, delayHours: 1, frequencyCapDays: 0, scale: 'THUMBS', lowRatingReasons: [{ id: slow, text: 'Lento' }], lowRatingBellEnabled: true, template: TEMPLATE })
      .expect(204);
    const ticketId = await openEmailTicket();
    await solve(ticketId);
    await runDueSurveyTasks();
    const page = `/v1/public/satisfaction-surveys/${encodeURIComponent(surveyTokenOf((await surveyNotices())[0]?.text ?? ''))}`;

    await w.http.post(page).type('form').send('rating=0').expect(200);
    await w.http.post(page).type('form').send('rating=0&reasonsOffered=1&comment=Lento').expect(303);
    await w.http.post(page).type('form').send('rating=0&reasonsOffered=1&comment=Lento').expect(303);
    await settle();

    expect(await w.connection.collection('outbox').countDocuments({ type: 'satisfaction.rated' })).toBe(3);
    expect(await w.connection.collection('agent_notifications').countDocuments({ recipientId: toBinary(w.ada), kind: 'SATISFACTION_LOW_RATING' })).toBe(1);
  });

  it('records survey-skipped when the ticket suppresses the survey', async () => {
    const ticketId = await openEmailTicket();
    await w.as(w.http.put(`/v1/tickets/${ticketId}/satisfaction-survey-suppressed`), w.agent(w.ada)).send({ suppressed: true }).expect(204);
    await solve(ticketId);
    w.clock.advance({ minutes: 60 });
    await runDueSurveyTasks();

    expect(await w.connection.collection('satisfaction_surveys').countDocuments({})).toBe(0);
    expect(await w.connection.collection('outbox').countDocuments({ type: 'satisfaction.survey-skipped' })).toBe(1);
    expect(google.sent(SUPPORT)).toHaveLength(0);
  });

  it('keeps the exclusion list of the product and skips the survey for an excluded company at send time, naming the reason in the activity (ADR-0086 §11)', async () => {
    const settingsOf = `/v1/products/${w.productA}/satisfaction-survey`;
    const configure = (lists: object) =>
      w.as(w.http.put(settingsOf), admin).send({ enabled: true, delayHours: 1, frequencyCapDays: 0, scale: 'THUMBS', lowRatingReasons: [], lowRatingBellEnabled: false, template: TEMPLATE, ...lists });
    const read = async () => satisfactionSurveySettingsSchema.parse((await w.as(w.http.get(settingsOf), w.agent(w.ada)).expect(200)).body);
    const company = ((await w.as(w.http.post('/v1/companies'), world.owner).send({ name: 'Constructora Excluida' }).expect(201)).body as { id: string }).id;
    const topic = ((await w.as(w.http.post(`/v1/products/${w.productA}/topics`), admin).send({ name: 'Sin encuesta' }).expect(201)).body as { id: string }).id;

    expect(await read()).toMatchObject({ excludedCompanyIds: [], excludedTopicIds: [] });
    await configure({ excludedCompanyIds: [company, company.toUpperCase()], excludedTopicIds: [topic] }).expect(204);
    expect(await read()).toMatchObject({ excludedCompanyIds: [company], excludedTopicIds: [topic] });
    await configure({}).expect(204); // a client that predates the list keeps it
    expect(await read()).toMatchObject({ excludedCompanyIds: [company], excludedTopicIds: [topic] });
    const unknownTopic = w.problem(await configure({ excludedTopicIds: ['00000000-0000-7000-8000-0000000000f9'] }).expect(422));
    expect([unknownTopic.code, unknownTopic.field]).toEqual(['INVALID_SATISFACTION_SURVEY_SETTINGS', 'excludedTopicIds']);
    expect(w.problem(await configure({ excludedCompanyIds: ['acme'] }).expect(422)).code).toBe('VALIDATION_FAILED');

    const ticketId = await openEmailTicket();
    await w.as(w.http.put(`/v1/tickets/${ticketId}/topic`), w.agent(w.ada)).send({ topicId: topic }).expect(204);
    await solve(ticketId);
    // Evaluated when the survey is due: the contact joins the company after the resolution.
    const contactId = fromBinary((await w.connection.collection('tickets').findOne({ _id: toBinary(ticketId) }))?.['contactId'] as never);
    await w.as(w.http.put(`/v1/products/${w.productA}/contacts/${contactId}/company`), admin).send({ companyId: company }).expect(204);
    await runDueSurveyTasks();

    expect(await w.connection.collection('satisfaction_surveys').countDocuments({})).toBe(0);
    expect(google.sent(SUPPORT)).toHaveLength(0);
    const skipped = await w.connection.collection('outbox').find({ type: 'satisfaction.survey-skipped' }).toArray();
    expect(skipped.map((row) => row['payload'] as unknown)).toEqual([{ ticketId, productId: w.productA, resolutionCycle: expect.any(Number), reason: 'EXCLUDED_COMPANY' }]);
    const activity = ticketActivityPageSchema.parse((await w.as(w.http.get(`/v1/tickets/${ticketId}/activity`), w.agent(w.ada)).expect(200)).body).items;
    expect(activity.find((line) => line.type === 'SATISFACTION_SURVEY_SKIPPED')).toMatchObject({ reason: 'EXCLUDED_COMPANY' });
  });

  const solveWebTicket = async (ticketId: string): Promise<void> => {
    const actor = await adaActor();
    expectOk(await w.app.get(AssignTicket).execute({ actor, ticketId, assigneeId: w.ada }));
    const status = await statuses();
    for (const statusId of [status.IN_PROGRESS, status.SOLVED]) {
      expectOk(await w.app.get(TransitionTicket).execute({ actor, ticketId, toStatusId: statusId }));
    }
    await settle();
  };

  it('cancels a pending send-survey when the ticket is reopened before it runs', async () => {
    const ticketId = ((await w.as(w.http.post('/v1/tickets'), await w.customer()).send({ body: 'Need help with billing' }).expect(201)).body as { id: string }).id;
    await settle();
    await solveWebTicket(ticketId);
    expect(await w.stored(ticketId)).toMatchObject({ statusCategory: 'SOLVED', resolutionCycle: 1 });
    const dedupe = sendSurveyDedupeKey(ticketId, 1);
    expect(await w.connection.collection('scheduled_tasks').countDocuments({ dedupeKey: dedupe, status: ScheduledTaskStatus.PENDING })).toBe(1);

    const pending = await w.connection.collection('scheduled_tasks').findOne({ dedupeKey: dedupe, status: ScheduledTaskStatus.PENDING });
    expect(pending).not.toBeNull();
    const pendingId = pending?._id;
    await w.as(w.http.post(`/v1/tickets/${ticketId}/messages`), await w.customer()).send({ body: 'Actually still need help' }).expect(201);
    await settle();
    expect(await w.connection.collection('scheduled_tasks').findOne({ _id: pendingId! })).toMatchObject({ status: ScheduledTaskStatus.CANCELLED });
    await w.connection.collection('scheduled_tasks').updateMany({ type: SEND_SATISFACTION_SURVEY_TASK, status: ScheduledTaskStatus.PENDING }, { $set: { runAt: w.clock.now() } });
    await runner.runDue();
    await settle();
    expect(await w.connection.collection('satisfaction_surveys').countDocuments({})).toBe(0);
    expect(google.sent(SUPPORT)).toHaveLength(0);
  });
});
