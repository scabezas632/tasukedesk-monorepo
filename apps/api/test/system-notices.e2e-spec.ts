import { randomBytes } from 'node:crypto';
import PostalMime from 'postal-mime';
import type { Connection } from 'mongoose';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { PollMailbox } from '../src/email/application/poll-mailbox.js';
import { DIRECTORY_CONNECTION } from '../src/shared/infrastructure/persistence/persistence.tokens.js';
import { fromBinary, toBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import { SeedExampleRules } from '../src/automations/application/seed-example-rules.js';
import { SendSystemNotice } from '../src/ticketing/application/send-system-notice.js';
import { SCHEDULER } from '../src/shared/infrastructure/scheduling/scheduling.tokens.js';
import type { Scheduler } from '../src/shared/application/scheduler.js';
import { FakeOpenEscalationsReader } from './fakes/fake-ticketing-ports.js';
import type { SystemNoticeKind } from '../src/ticketing/application/system-notice.policy.js';
import { configurationWorld } from './support/configuration-world.js';
import { FakeGoogle } from './support/fake-google-server.js';
import { connectMailbox } from './support/mailbox-connection.js';
import { TEST_TENANT_ID } from './support/tenant.js';
import type { Headers } from './support/ticketing-world.js';
import { configureLegacyNotice } from './support/legacy-notice-settings.js';

const SUPPORT = 'soporte@acme.example.com';
const TEMPLATE = 'Hola, registramos tu mensaje «{{ticket.subject}}» con el número {{ticket.number}}.\n\nEquipo de {{product.name}}';
const ESCALATION = '00000000-0000-7000-8000-0000000000f1';
const ESCALATION_TEMPLATE = 'Hola {{contact.firstName}}: tu consulta {{ticket.number}} necesita la revisión de otro equipo de {{product.name}}.';
const google = new FakeGoogle({ clientId: 'tasuke-client', clientSecret: 'tasuke-secret' });
await google.start();

/**
 * The automatic notices of golden rule 1 through the app, against the fake of Gmail: the acknowledgement, now the product's pre-created rule «Acuse de recibo»
 * (ADR-0085 §9: TicketOpened from the outbox runs the rule, whose notice the scheduler task sends through the system notice port), the NOT_SUPPORT notice of
 * ADR-0035 §3-4, and the old acknowledgement and escalation notice of ADR-0050 and ADR-0053 that were scheduled before the release that replaced them by rules
 * (the test schedules their tasks with the payloads that release wrote).
 */
describe('email through the app: automatic notices', () => {
  const escalations = new FakeOpenEscalationsReader();
  const world = configurationWorld({
    gmail: { oauth: { clientId: 'tasuke-client', clientSecret: 'tasuke-secret', redirectUri: 'https://desk.acme.example.com/mailboxes/callback' }, endpoints: google.endpoints() },
    secretSealing: { keyring: { activeKeyId: 'k1', keys: [{ id: 'k1', key: randomBytes(32) }] } },
    scheduler: { enabled: false },
    openEscalations: escalations,
  });
  const { w } = world;
  let admin: Headers;
  let support: string;
  let acknowledgementRule: string;
  let sequence = 0;

  afterAll(async () => {
    await google.stop();
  });
  beforeEach(async () => {
    await Promise.all(
      ['support_mailboxes', 'mailbox_connection_attempts', 'mailbox_sync', 'email_conversations', 'email_sent_replies', 'scheduled_tasks', 'system_notices', 'system_notice_quotas', 'automation_rules', 'automation_rule_orders', 'automation_rule_runs', 'automation_notice_rule_seeds', 'automation_example_seeds'].map((name) => w.connection.collection(name).deleteMany({})),
    );
    await w.app.get<Connection>(DIRECTORY_CONNECTION).collection('mailbox_addresses').deleteMany({});
    google.reset();
    admin = await world.productAdminOf(w.productA);
    support = await connectMailbox(w, admin, google, SUPPORT, w.productA);
    // The product configured its acknowledgement before it got its pre-created rules: the rule takes it over, on and with its text (ADR-0085 §9).
    await configureLegacyNotice(w.app, 'acknowledgement', w.productA, { enabled: true, template: TEMPLATE });
    await w.app.get(SeedExampleRules).execute({ tenantId: TEST_TENANT_ID, productId: w.productA });
    acknowledgementRule = fromBinary((await w.connection.collection('automation_notice_rule_seeds').findOne({}))?.['acknowledgementRuleId'] as never);
  });

  const switchRule = async (ruleId: string, to: 'enable' | 'disable') => w.as(w.http.post(`/v1/products/${w.productA}/automation-rules/${ruleId}/${to}`), admin).expect(204);
  /** The task the release before ADR-0085 §9 scheduled for an old notice, with the payload it wrote; it may still be pending when the new release starts. */
  const scheduleOldNotice = async (payload: { ticketId: string; kind: 'ACKNOWLEDGEMENT'; messageId: string } | { ticketId: string; kind: 'ESCALATION_NOTICE'; windowKey: string }) =>
    w.app.get<Scheduler>(SCHEDULER).schedule({
      type: 'ticketing.send-system-notice',
      payload,
      runAt: new Date(),
      dedupeKey: `ticketing.send-system-notice:${payload.kind}:${payload.ticketId}${payload.kind === 'ESCALATION_NOTICE' ? `:${payload.windowKey}` : ''}`,
    });

  const poll = (mailboxId = support) => w.app.get(PollMailbox).execute({ tenantId: TEST_TENANT_ID, mailboxId });
  const mail = (headers: readonly string[], options: { authenticated?: boolean } = {}): string => {
    sequence += 1;
    return [...headers, `Message-ID: <m${String(sequence)}@example.org>`, ...(options.authenticated === false ? [] : ['Authentication-Results: mx.google.com; dkim=pass header.d=example.org']), '', 'Mi tarjeta 4111 no funciona'].join('\r\n');
  };
  /** What the scheduler runner would do: the dispatcher hands TicketOpened to its consumers, then every notice task due runs once. */
  const runNotices = async (): Promise<void> => {
    await w.dispatcher.drain();
    const tasks = await w.connection.collection('scheduled_tasks').find({ type: 'ticketing.send-system-notice', status: 'PENDING' }).toArray();
    for (const task of tasks) {
      const payload = task['payload'] as { ticketId: string; messageId?: string; windowKey?: string; ruleId?: string; noticeKey?: string; kind: SystemNoticeKind };
      await w.app.get(SendSystemNotice).execute({ tenantId: TEST_TENANT_ID, ...payload, attempt: 1 });
      await w.connection.collection('scheduled_tasks').updateOne({ _id: task._id }, { $set: { status: 'COMPLETED' } });
    }
  };
  const notices = async () => Promise.all(google.sent(SUPPORT).map((sent) => PostalMime.parse(sent.raw)));
  const recordsByReason = async (): Promise<string[]> => (await w.connection.collection('system_notices').find().toArray()).map((doc) => String(doc['reason'] ?? doc['status']));

  it('acknowledges a new e-mail ticket once, by its pre-created rule, in its thread, as an automatic reply with the number and never the message', async () => {
    google.deliver(SUPPORT, mail(['From: "Jane Doe" <jane@example.org>', `To: ${SUPPORT}`, 'Subject: Mi pedido']));
    await poll();
    await runNotices();
    await runNotices(); // a redelivered event, a task run again

    const sent = await notices();
    expect(sent).toHaveLength(1);
    const ticket = await w.connection.collection('tickets').findOne({});
    expect(sent[0]).toMatchObject({ to: [{ address: 'jane@example.org' }], subject: 'Re: Mi pedido', inReplyTo: `<m${String(sequence)}@example.org>` });
    const productName = String((await w.connection.collection('products').findOne({ prefix: 'AAA' }))?.['name']);
    expect(sent[0]?.text).toBe(`Hola, registramos tu mensaje «Mi pedido» con el número ${String(ticket?.['number'])}.\n\nEquipo de ${productName}`);
    expect(sent[0]?.text).not.toContain('4111');
    expect(sent[0]?.headers.find((header) => header.key === 'auto-submitted')?.value).toBe('auto-replied');
    expect(google.sent(SUPPORT)[0]?.threadId).toBe([...google.account(SUPPORT).messages.values()][0]?.threadId);

    await w.dispatcher.drain();
    const audit = await w.audit.listByAggregate('Ticket', fromBinary(ticket?._id as never));
    expect(audit.filter((entry) => entry.eventType === 'ticketing.automation-notice-sent').map((entry) => entry.facts)).toEqual([expect.objectContaining({ ruleId: acknowledgementRule })]);
    expect(await w.connection.collection('scheduled_tasks').countDocuments({ 'payload.kind': 'ACKNOWLEDGEMENT' })).toBe(0); // the old acknowledgement is no longer scheduled
  });

  it('still sends an old acknowledgement scheduled before the deploy, once, when the rule sent nothing', async () => {
    await switchRule(acknowledgementRule, 'disable');
    google.deliver(SUPPORT, mail(['From: "Jane Doe" <jane@example.org>', `To: ${SUPPORT}`, 'Subject: Mi pedido']));
    await poll();
    const ticket = await w.connection.collection('tickets').findOne({});
    const message = await w.connection.collection('messages').findOne({ ticketId: ticket?._id });
    await scheduleOldNotice({ ticketId: fromBinary(ticket?._id as never), kind: 'ACKNOWLEDGEMENT', messageId: fromBinary(message?._id as never) });
    await runNotices();
    await runNotices();

    expect(await notices()).toHaveLength(1);
    expect((await w.connection.collection('system_notices').find().toArray()).map((doc): unknown[] => [doc['kind'], doc['status']])).toEqual([['ACKNOWLEDGEMENT', 'SENT']]);
  });

  it('never sends both an old acknowledgement and the notice of the rule that replaced it for one ticket (an old process scheduled both)', async () => {
    google.deliver(SUPPORT, mail(['From: "Jane Doe" <jane@example.org>', `To: ${SUPPORT}`, 'Subject: Mi pedido']));
    await poll();
    const ticket = await w.connection.collection('tickets').findOne({});
    const message = await w.connection.collection('messages').findOne({ ticketId: ticket?._id });
    await scheduleOldNotice({ ticketId: fromBinary(ticket?._id as never), kind: 'ACKNOWLEDGEMENT', messageId: fromBinary(message?._id as never) });
    await runNotices();

    expect(await notices()).toHaveLength(1);
    expect((await recordsByReason()).sort()).toEqual(['SENT', 'SUPERSEDED']);
  });

  it('sends the notice of a rule through the system notice port, once per rule and event, with its template and the allowed fields only (ADR-0085 §3)', async () => {
    await switchRule(acknowledgementRule, 'disable');
    const created = (await w.as(w.http.post(`/v1/products/${w.productA}/automation-rules`), admin).send({
      name: 'Acuse por regla',
      enabled: true,
      trigger: { type: 'EVENT', event: 'TICKET_CREATED' },
      conditions: { all: [{ field: 'CHANNEL', operator: 'IS', value: 'EMAIL' }], any: [] },
      actions: [{ type: 'SEND_CUSTOMER_NOTICE', template: 'Hola {{contact.firstName}}: recibimos «{{ticket.subject}}» como {{ticket.number}}.' }],
      stopProcessing: false,
    }).expect(201)).body as { id: string };
    google.deliver(SUPPORT, mail(['From: "Jane Doe" <jane@example.org>', `To: ${SUPPORT}`, 'Subject: Mi pedido']));
    await poll();
    await runNotices();
    await runNotices();

    const sent = await notices();
    expect(sent).toHaveLength(1);
    const ticket = await w.connection.collection('tickets').findOne({});
    expect(sent[0]?.text).toBe(`Hola Jane: recibimos «Mi pedido» como ${String(ticket?.['number'])}.`);
    expect(sent[0]?.text).not.toContain('4111');
    const task = await w.connection.collection('scheduled_tasks').findOne({ 'payload.kind': 'AUTOMATION_NOTICE' });
    expect(Object.keys(task?.['payload'] as object).sort()).toEqual(['kind', 'noticeKey', 'ruleId', 'ticketId']); // ids only: never a template nor an address
    await w.dispatcher.drain();
    const ticketId = fromBinary(ticket?._id as never);
    const history = (await w.as(w.http.get(`/v1/tickets/${ticketId}/activity`), admin).expect(200)).body as { items: Array<Record<string, unknown>> };
    expect(history.items.filter((line) => line['type'] === 'AUTOMATION_NOTICE_SENT')).toEqual([expect.objectContaining({ ruleId: created.id })]);
  });

  it('does not acknowledge an unauthenticated sender, a noreply address, automatic mail nor the e-mail of a product whose rule is off', async () => {
    google.deliver(SUPPORT, mail(['From: jane@example.org', `To: ${SUPPORT}`, 'Subject: Sin firma'], { authenticated: false }));
    google.deliver(SUPPORT, mail(['From: noreply@example.org', `To: ${SUPPORT}`, 'Subject: Pedido 77']));
    google.deliver(SUPPORT, mail(['From: bo@example.org', `To: ${SUPPORT}`, 'Subject: Fuera de la oficina', 'Auto-Submitted: auto-replied']));
    await poll();
    await runNotices();
    expect(google.sent(SUPPORT)).toEqual([]);
    expect((await recordsByReason()).sort()).toEqual(['SENDER_NOT_AUTHENTICATED', 'SYSTEM_ADDRESS']); // the automatic mail opened no ticket at all (ADR-0024)

    await switchRule(acknowledgementRule, 'disable');
    google.deliver(SUPPORT, mail(['From: cy@example.org', `To: ${SUPPORT}`, 'Subject: Hola']));
    await poll();
    await runNotices();
    expect(google.sent(SUPPORT)).toEqual([]);
  });

  it('never sends through a READ_ONLY mailbox, and never in triage', async () => {
    await w.as(w.http.put(`/v1/mailboxes/${support}`), admin).send({ aliases: [], plusAddressing: false, mode: 'READ_ONLY' }).expect(204);
    google.deliver(SUPPORT, mail(['From: jane@example.org', `To: ${SUPPORT}`, 'Subject: Sombra']));
    await poll();
    const contact = await connectMailbox(w, world.owner, google, 'contacto@acme.example.com', null);
    google.deliver('contacto@acme.example.com', mail(['From: jane@example.org', 'To: contacto@acme.example.com', 'Subject: Consulta general']));
    await poll(contact);
    await runNotices();
    expect(google.sent(SUPPORT)).toEqual([]);
    expect(google.sent('contacto@acme.example.com')).toEqual([]);
    expect(await recordsByReason()).toEqual(['MAILBOX_READ_ONLY']);
  });

  it('acknowledges at most three e-mails of one address in 24 hours', async () => {
    for (let i = 0; i < 4; i += 1) google.deliver(SUPPORT, mail(['From: jane@example.org', `To: ${SUPPORT}`, `Subject: Pedido ${String(i)}`]));
    await poll();
    await runNotices();
    expect(google.sent(SUPPORT)).toHaveLength(3);
    expect((await recordsByReason()).filter((reason) => reason === 'RATE_LIMITED')).toHaveLength(1);
  });

  it('tells a customer who writes on a ticket discarded as NOT_SUPPORT, once, with the fixed text and nothing of the ticket', async () => {
    await switchRule(acknowledgementRule, 'disable');
    google.deliver(SUPPORT, mail(['From: jane@example.org', `To: ${SUPPORT}`, 'Subject: Quiero comprar']));
    await poll();
    const first = sequence;
    const ticket = await w.connection.collection('tickets').findOne({});
    const ticketId = fromBinary(ticket?._id as never);
    await w.as(w.http.post(`/v1/tickets/${ticketId}/discard`), w.agent(w.ada)).send({ reason: 'NOT_SUPPORT' }).expect(200);

    for (let i = 0; i < 2; i += 1) google.deliver(SUPPORT, mail(['From: jane@example.org', `To: ${SUPPORT}`, 'Subject: Re: Quiero comprar', `In-Reply-To: <m${String(first)}@example.org>`]));
    await poll();
    await runNotices();

    const sent = await notices();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ subject: 'Tu mensaje no llegó a soporte', to: [{ address: 'jane@example.org' }], replyTo: [{ address: SUPPORT }] });
    expect(google.sent(SUPPORT)[0]?.raw).not.toMatch(/Quiero comprar|4111|AAA-/);
    expect(await w.connection.collection('tickets').countDocuments()).toBe(1);
  });

  it('still sends an old escalation notice scheduled before the deploy, once per window, in the thread and with nothing of the escalation (ADR-0053)', async () => {
    await switchRule(acknowledgementRule, 'disable');
    await configureLegacyNotice(w.app, 'escalationNotice', w.productA, { enabled: true, template: ESCALATION_TEMPLATE });
    google.deliver(SUPPORT, mail(['From: "Jane Doe" <jane@example.org>', `To: ${SUPPORT}`, 'Subject: Mi pedido']));
    await poll();
    const ticket = await w.connection.collection('tickets').findOne({});
    const ticketId = fromBinary(ticket?._id as never);

    escalations.open(ticketId, ESCALATION);
    await scheduleOldNotice({ ticketId, kind: 'ESCALATION_NOTICE', windowKey: ESCALATION });
    await scheduleOldNotice({ ticketId, kind: 'ESCALATION_NOTICE', windowKey: ESCALATION }); // scheduled twice
    expect(await w.connection.collection('scheduled_tasks').countDocuments({ type: 'ticketing.send-system-notice', status: 'PENDING' })).toBe(1);
    await runNotices();
    await runNotices();

    const sent = await notices();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: [{ address: 'jane@example.org' }], subject: 'Re: Mi pedido', inReplyTo: `<m${String(sequence)}@example.org>` });
    expect(sent[0]?.text).toContain(`Hola Jane: tu consulta ${String(ticket?.['number'])} necesita la revisión`);
    expect(sent[0]?.headers.find((header) => header.key === 'auto-submitted')?.value).toBe('auto-replied');
    expect(google.sent(SUPPORT)[0]?.raw).not.toMatch(/4111/);
    expect(await w.connection.collection('tickets').findOne({})).toMatchObject({ statusId: ticket?.['statusId'], statusCategory: ticket?.['statusCategory'], firstResponseAt: ticket?.['firstResponseAt'] ?? null });

    await w.dispatcher.drain();
    const audit = await w.audit.listByAggregate('Ticket', ticketId);
    expect(audit.filter((entry) => entry.eventType === 'ticketing.escalation-notice-sent').map((entry) => entry.facts)).toEqual([{ ticketId, productId: w.productA }]);
    expect(audit.some((entry) => entry.eventType === 'ticketing.reply-delivered')).toBe(false);
    escalations.close(ticketId);
  });

  it('sends nothing for an old escalation notice whose window was closed during the grace wait', async () => {
    await configureLegacyNotice(w.app, 'escalationNotice', w.productA, { enabled: true, template: ESCALATION_TEMPLATE });
    await switchRule(acknowledgementRule, 'disable');
    google.deliver(SUPPORT, mail(['From: jane@example.org', `To: ${SUPPORT}`, 'Subject: Otra consulta']));
    await poll();
    const ticketId = fromBinary((await w.connection.collection('tickets').findOne({ 'pii.originalSubject': 'Otra consulta' }))?._id as never);
    await scheduleOldNotice({ ticketId, kind: 'ESCALATION_NOTICE', windowKey: ESCALATION });
    await runNotices();
    expect(google.sent(SUPPORT)).toEqual([]);
    expect((await w.connection.collection('system_notices').find({ kind: 'ESCALATION_NOTICE' }).toArray()).map((doc): unknown[] => [doc['status'], doc['reason'], doc['windowKey']])).toEqual([['SKIPPED', 'WINDOW_CLOSED', ESCALATION]]);
  });

  /**
   * ADR-0095 sections 6 and 10: the destination's pre-created «Aviso al mover» and «Aviso al dividir» tell the e-mail customer the new number from the
   * destination's mailbox, through the system notice port, with the previous number and never the reason; the destination's «ticket creado» rules (its
   * acknowledgement) stay silent for the moved or split ticket.
   */
  describe('the notices of a ticket moved or split to another product', () => {
    const SUPPORT_B = 'soporte-b@acme.example.com';
    const REASON = 'Canary reason: it belongs to the other product';

    beforeEach(async () => {
      await connectMailbox(w, await world.productAdminOf(w.productB), google, SUPPORT_B, w.productB);
      await configureLegacyNotice(w.app, 'acknowledgement', w.productB, { enabled: true, template: TEMPLATE });
      await w.app.get(SeedExampleRules).execute({ tenantId: TEST_TENANT_ID, productId: w.productB });
    });

    const productNameOf = async (prefix: string) => String((await w.connection.collection('products').findOne({ prefix }))?.['name']);
    const sentFromB = async () => Promise.all(google.sent(SUPPORT_B).map((sent) => PostalMime.parse(sent.raw)));
    const firstTicket = async () => {
      google.deliver(SUPPORT, mail(['From: "Jane Doe" <jane@example.org>', `To: ${SUPPORT}`, 'Subject: Mi pedido']));
      await poll();
      await runNotices();
      const ticket = await w.connection.collection('tickets').findOne({});
      return { ticketId: fromBinary(ticket?._id as never), number: String(ticket?.['number']) };
    };

    it('sends «Aviso al mover» once from the destination\'s mailbox, with both numbers, and no acknowledgement of the destination', async () => {
      const origin = await firstTicket();
      const moved = (await w.as(w.http.post(`/v1/tickets/${origin.ticketId}/product-move`), w.agent(w.ada)).send({ productId: w.productB, reason: REASON }).expect(200)).body as { toTicketId: string; number: string };
      await runNotices();
      await runNotices();

      const sent = await sentFromB();
      expect(sent).toHaveLength(1);
      expect(sent[0]).toMatchObject({ to: [{ address: 'jane@example.org' }] });
      expect(sent[0]?.text).toBe(`Hola Jane: tu consulta ${origin.number} ahora la atiende el equipo de ${await productNameOf('BBB')} con el número ${moved.number}. Si quieres agregar algo, responde a este correo.`);
      expect(google.sent(SUPPORT_B)[0]?.raw).not.toMatch(/4111|Canary/);
      const records = await w.connection.collection('system_notices').find({ productId: toBinary(w.productB) }).toArray();
      expect(records.map((doc): unknown => doc['status'])).toEqual(['SENT']);
    });

    it('sends «Aviso al dividir» from the destination for a split into it, and nothing for a split within the product', async () => {
      const origin = await firstTicket();
      google.deliver(SUPPORT, mail(['From: "Jane Doe" <jane@example.org>', `To: ${SUPPORT}`, 'Subject: Re: Mi pedido', `In-Reply-To: <m${String(sequence)}@example.org>`]));
      google.deliver(SUPPORT, mail(['From: "Jane Doe" <jane@example.org>', `To: ${SUPPORT}`, 'Subject: Re: Mi pedido', `In-Reply-To: <m${String(sequence)}@example.org>`]));
      await poll();
      await runNotices();
      const customerMessages = await w.connection.collection('messages').find({ ticketId: toBinary(origin.ticketId), visibility: 'PUBLIC' }).sort({ createdAt: 1, _id: 1 }).toArray();
      const [, toOther, within] = customerMessages.map((message) => fromBinary(message._id as never));
      const split = (messageId: string, body: object) => w.as(w.http.post(`/v1/tickets/${origin.ticketId}/messages/${messageId}/split`), w.agent(w.ada)).send(body);
      const created = (await split(toOther as string, { productId: w.productB, reason: REASON }).expect(201)).body as { number: string };
      await split(within as string, {}).expect(201);
      await runNotices();
      await runNotices();

      const sent = await sentFromB();
      expect(sent.map((notice) => notice.text)).toEqual([
        `Hola Jane: lo que nos contaste en tu consulta ${origin.number} lo atiende ahora el equipo de ${await productNameOf('BBB')} con el número ${created.number}. Tu consulta ${origin.number} sigue abierta.`,
      ]);
      expect(google.sent(SUPPORT_B)[0]?.raw).not.toMatch(/4111|Canary/);
      expect(await notices()).toHaveLength(1); // the acknowledgement of the original only: a split within the product gets no notice
    });
  });
});

