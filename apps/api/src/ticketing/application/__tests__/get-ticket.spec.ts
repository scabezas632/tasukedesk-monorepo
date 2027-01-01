import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { aCustomField, DEFAULT_SLA_POLICY, FakeCustomFieldFormDirectory, FakeReplySettingsDirectory, FakeSlaTermsDirectory, FakeStatusDirectory, FakeWorkflowDirectory, slaKeeper, slaOn } from '../../../../test/fakes/fake-ticketing-ports.js';
import { InMemoryGroupMembershipDirectory } from '../../../../test/in-memory/in-memory-group-membership.directory.js';
import { InMemoryMessageRepository } from '../../../../test/in-memory/in-memory-message.repository.js';
import { InMemoryTicketRepository } from '../../../../test/in-memory/in-memory-ticket.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { followUpPorts } from '../../../../test/support/follow-up-ports.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option } from '../../../shared/kernel/result.js';
import type { ActorRef, ProductRole } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { StatusCategory } from '../../../shared/kernel/status-category.js';
import { Message } from '../../domain/message.js';
import { Ticket } from '../../domain/ticket.js';
import { TicketNumber } from '../../domain/ticket-number.js';
import { TicketNotFoundError } from '../../domain/ticketing.errors.js';
import { AddCustomerMessage } from '../add-customer-message.js';
import { AddInternalNote } from '../add-internal-note.js';
import { GetTicket } from '../get-ticket.js';
import type { ReplySettingsDirectory } from '../ports/reply-settings.directory.js';
import type { TicketCustomFieldValue } from '../../domain/ticket-custom-fields.js';
import { TicketSlaReadout } from '../ticket-sla-readout.js';
import { startClocksOf } from '../../../../test/support/sla-clocks.js';
import { leaveFirstResponseClock } from '../../../../test/fakes/first-response-clock.js';
import { TicketAccessPolicy } from '../ticket-access.policy.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000bb';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const SPECIALISTS = '00000000-0000-7000-8000-0000000000b2';
const STATUS = '00000000-0000-7000-8000-0000000000c1';
const ESCALATED = '00000000-0000-7000-8000-0000000000c5';
const PAUSED = '00000000-0000-7000-8000-0000000000c6';
const TOPIC = '00000000-0000-7000-8000-0000000000f1';
const JANE = '00000000-0000-7000-8000-0000000000c9';
const JOHN = '00000000-0000-7000-8000-0000000000ca';
const COMPANY = '00000000-0000-7000-8000-0000000000dd';
const ADA = '00000000-0000-7000-8000-0000000000e1';
const GRACE = '00000000-0000-7000-8000-0000000000e2';
const SECRET_EMAIL = 'jane.doe@acme.example.com';

const agent = (agentId: string, role: ProductRole | null, teamIds: readonly string[], options: { productId?: string; tenantAdmin?: boolean } = {}): ActorRef => ({
  type: 'AGENT',
  tenantId: TEST_TENANT_ID,
  agentId,
  tenantAdmin: options.tenantAdmin ?? false,
  memberships: role === null ? [] : [{ productId: options.productId ?? PRODUCT, role }],
  teamIds,
});
const customer = (contactId = JANE, productId = PRODUCT): ActorRef => ({ type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId, productId, companyScope: false });

describe('GetTicket (docs/04: the customer sees their own ticket and its PUBLIC messages; agents see the ticket they work on)', () => {
  let tickets: InMemoryTicketRepository;
  let messages: InMemoryMessageRepository;
  let statuses: FakeStatusDirectory;
  let get: GetTicket;
  let ticketId: string;
  let openingMessageId: string;
  let clock: FakeClock;
  const ids = new FakeIdGenerator();
  let contexts: DefaultDomainContextFactory;

  beforeEach(async () => {
    clock = new FakeClock(new Date('2026-06-01T12:00:00.000Z')); // fresh per test: the conversation below moves it
    contexts = new DefaultDomainContextFactory(clock, ids);
    tickets = new InMemoryTicketRepository();
    messages = new InMemoryMessageRepository();
    statuses = new FakeStatusDirectory();
    statuses.set(PRODUCT, STATUS, StatusCategory.OPEN);
    const policy = new TicketAccessPolicy();
    const uow = new InMemoryUnitOfWork();
    get = new GetTicket(tickets, messages, statuses, policy);
    openingMessageId = ids.next();
    const opened = expectOk(
      Ticket.open(
        {
          number: expectOk(TicketNumber.of('IBU', 1042)),
          productId: PRODUCT,
          ownerTeamId: TEAM,
          statusId: STATUS,
          workflowVersion: 2,
          source: 'API',
          priority: 'HIGH',
          topicId: TOPIC,
          externalId: 'order-17',
          contactId: JANE,
          contact: { displayName: 'Jane Doe', email: SECRET_EMAIL, companyId: COMPANY },
          firstMessageId: openingMessageId,
          firstMessageBody: 'My invoice is wrong',
          subject: 'Duplicate charge on my card',
        },
        contexts.create({ actor: customer() }),
      ),
    );
    expectOk(await tickets.save(opened));
    ticketId = opened.id;
    expectOk(await messages.save(expectOk(Message.openingMessage({ id: openingMessageId, ticketId, contactId: JANE, body: 'My invoice is wrong' }, contexts.create({ actor: customer() })))));
    // The conversation grows through the real use cases: a note, then the customer answers.
    clock.advance({ minutes: 5 });
    expectOk(await new AddInternalNote(tickets, messages, statuses, policy, uow, contexts).execute({ bodyFormat: 'PLAIN', actor: agent(ADA, 'AGENT', [TEAM]), ticketId, body: 'Looks like a duplicated charge' }));
    clock.advance({ minutes: 5 });
    expectOk(await new AddCustomerMessage(tickets, messages, statuses, policy, uow, contexts, new FakeWorkflowDirectory(), new FakeAppLogger(), followUpPorts(ids), slaKeeper()).execute({ actor: customer(), ticketId, body: 'Any news?' }));
  });

  describe('the customer who owns the ticket', () => {
    it('sees the ticket and ONLY its PUBLIC messages, oldest first, and nothing else (the view is exactly this)', async () => {
      const view = expectOk(await get.execute({ actor: customer(), ticketId }));
      expect(view).toEqual({
        viewer: 'CONTACT',
        id: ticketId,
        number: 'IBU-1042',
        createdAt: new Date('2026-06-01T12:00:00.000Z'),
        subject: 'Duplicate charge on my card',
        statusCategory: 'OPEN',
        messages: [
          { id: openingMessageId, author: 'CUSTOMER', body: 'My invoice is wrong', bodyFormat: 'PLAIN', createdAt: new Date('2026-06-01T12:00:00.000Z'), attachments: [] },
          { id: expect.any(String), author: 'CUSTOMER', body: 'Any news?', bodyFormat: 'PLAIN', createdAt: new Date('2026-06-01T12:10:00.000Z'), attachments: [] },
        ],
        customFields: [], // ADR-0118 §10: none without values
        editableCustomFields: [], // nor any field to edit without the form
      });
    });

    // ADR-0116 §9: a customer of a group's widget reads their own ticket of a product that is a member of the group now, or one that entered through the group.
    it('is read by the same contact through a group whose members include its product, read now, as the same customer view', async () => {
      const GROUP = '00000000-0000-7000-8000-0000000000f7';
      const groups = new InMemoryGroupMembershipDirectory();
      const viaGroup = new GetTicket(tickets, messages, statuses, new TicketAccessPolicy(), undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, groups);
      const ofGroup = (contactId = JANE): ActorRef => ({ type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId, groupId: GROUP, companyScope: false });
      expectErr(await viaGroup.execute({ actor: ofGroup(), ticketId }), TicketNotFoundError); // its product is no member yet
      groups.add(GROUP, PRODUCT);
      expect(expectOk(await viaGroup.execute({ actor: ofGroup(), ticketId }))).toEqual(expectOk(await get.execute({ actor: customer(), ticketId })));
      expectErr(await viaGroup.execute({ actor: ofGroup(JOHN), ticketId }), TicketNotFoundError);
      groups.remove(GROUP, PRODUCT);
      const stored = (await tickets.findById(ticketId)).unwrap();
      expectOk(await tickets.save(Ticket.fromSnapshot({ ...stored.toSnapshot(), groupId: GROUP, aliasId: '00000000-0000-7000-8000-0000000000f8', aliasLabel: 'Algo no funciona' })));
      expect(expectOk(await viaGroup.execute({ actor: ofGroup(), ticketId })).viewer).toBe('CONTACT'); // entered through the group: still theirs
    });

    // ADR-0116 §8: the agent reads the group the ticket entered through (recorded, not shown) and the label of the alias; the customer reads neither here.
    it('gives the agent the group and the alias label the ticket entered with, and the customer neither', async () => {
      const GROUP = '00000000-0000-7000-8000-0000000000f7';
      const stored = (await tickets.findById(ticketId)).unwrap();
      expectOk(await tickets.save(Ticket.fromSnapshot({ ...stored.toSnapshot(), groupId: GROUP, aliasId: '00000000-0000-7000-8000-0000000000f8', aliasLabel: 'Algo no funciona' })));
      expect(expectOk(await get.execute({ actor: agent(ADA, 'AGENT', [TEAM]), ticketId }))).toMatchObject({ viewer: 'AGENT', groupId: GROUP, aliasLabel: 'Algo no funciona' });
      const mine = expectOk(await get.execute({ actor: customer(), ticketId }));
      expect(Object.keys(mine)).not.toContain('groupId');
      expect(Object.keys(mine)).not.toContain('aliasLabel');
    });

    // ADR-0118 §8, §10: the «Contexto» of the ticket detail is the agents'; the customer's view never carries it (golden rule 7).
    it('gives the agent the system context the ticket was opened with, null without one, and the customer nothing of it', async () => {
      expect(expectOk(await get.execute({ actor: agent(ADA, 'AGENT', [TEAM]), ticketId }))).toMatchObject({ viewer: 'AGENT', systemContext: null });
      const systemContext = { sourcePage: { url: 'https://app.example.com/obras/12', title: 'Planos' }, browser: 'Chrome 131', os: 'Windows', viewport: { width: 1280, height: 720 }, language: 'es-CL', widgetVersion: '0.11.0' };
      const stored = (await tickets.findById(ticketId)).unwrap();
      expectOk(await tickets.save(Ticket.fromSnapshot({ ...stored.toSnapshot(), systemContext })));
      expect(expectOk(await get.execute({ actor: agent(ADA, 'AGENT', [TEAM]), ticketId }))).toMatchObject({ viewer: 'AGENT', systemContext });
      const mine = expectOk(await get.execute({ actor: customer(), ticketId }));
      expect(Object.keys(mine)).not.toContain('systemContext');
      for (const value of ['app.example.com', 'Chrome 131', 'es-CL']) expect(JSON.stringify(mine)).not.toContain(value);
    });

    // ADR-0118 §3, §10: agents read every value; the customer only those of active fields visible to them and not hidden for the topic.
    it('gives the agent every custom field value and the customer only the ones they may edit', async () => {
      const [PROJECT, INTERNAL, HIDDEN, ARCHIVED] = ['00000000-0000-7000-8000-00000000f101', '00000000-0000-7000-8000-00000000f102', '00000000-0000-7000-8000-00000000f103', '00000000-0000-7000-8000-00000000f104'];
      const forms = new FakeCustomFieldFormDirectory();
      forms.define(PRODUCT, [
        aCustomField({ id: PROJECT, key: 'project' }),
        aCustomField({ id: INTERNAL, key: 'internal', visibleToCustomer: false }),
        aCustomField({ id: HIDDEN, key: 'hidden', defaultRule: 'HIDDEN' }),
        aCustomField({ id: ARCHIVED, key: 'archived', archived: true }),
      ]);
      const customFields: TicketCustomFieldValue[] = [
        { fieldId: PROJECT, key: 'project', fill: 'MANUAL', value: 'Las Condes' },
        { fieldId: INTERNAL, key: 'internal', fill: 'MANUAL', value: 'Agents only' },
        { fieldId: HIDDEN, key: 'hidden', fill: 'MANUAL', value: 'Not for this topic' },
        { fieldId: ARCHIVED, key: 'archived', fill: 'MANUAL', value: true },
      ];
      const stored = (await tickets.findById(ticketId)).unwrap();
      expectOk(await tickets.save(Ticket.fromSnapshot({ ...stored.toSnapshot(), customFields })));
      const withForms = new GetTicket(tickets, messages, statuses, new TicketAccessPolicy(), undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, forms);
      expect(expectOk(await withForms.execute({ actor: agent(ADA, 'AGENT', [TEAM]), ticketId }))).toMatchObject({ viewer: 'AGENT', customFields });
      expect(expectOk(await withForms.execute({ actor: customer(), ticketId }))).toMatchObject({ viewer: 'CONTACT', customFields: [customFields[0]] });
      expect(expectOk(await get.execute({ actor: customer(), ticketId }))).toMatchObject({ customFields: [] }); // without the form, none
    });

    // ADR-0118 §10: the customer's view says which fields they may edit and how, empty ones included, so the widget can label and edit them; never another field.
    it('gives the customer the definitions of the fields they may edit, empty ones included, and the agent none', async () => {
      const [PROJECT, PLATFORM, REQUIRED, INTERNAL, HIDDEN, ARCHIVED] = [
        '00000000-0000-7000-8000-00000000f201',
        '00000000-0000-7000-8000-00000000f202',
        '00000000-0000-7000-8000-00000000f203',
        '00000000-0000-7000-8000-00000000f204',
        '00000000-0000-7000-8000-00000000f205',
        '00000000-0000-7000-8000-00000000f206',
      ];
      const options = [{ value: 'web', label: 'Web' }, { value: 'app', label: 'App móvil' }];
      const forms = new FakeCustomFieldFormDirectory();
      forms.define(PRODUCT, [
        aCustomField({ id: PROJECT, key: 'project', label: 'Obra', help: 'La obra afectada' }),
        aCustomField({ id: PLATFORM, key: 'platform', label: 'Plataforma', type: 'SELECT', options }),
        aCustomField({ id: REQUIRED, key: 'contract', label: 'Contrato', defaultRule: 'REQUIRED' }),
        aCustomField({ id: INTERNAL, key: 'internal', visibleToCustomer: false }),
        aCustomField({ id: HIDDEN, key: 'hidden', defaultRule: 'HIDDEN' }),
        aCustomField({ id: ARCHIVED, key: 'archived', archived: true }),
      ]);
      const stored = (await tickets.findById(ticketId)).unwrap();
      expectOk(await tickets.save(Ticket.fromSnapshot({ ...stored.toSnapshot(), customFields: [{ fieldId: PROJECT, key: 'project', fill: 'MANUAL', value: 'Las Condes' }] })));
      const withForms = new GetTicket(tickets, messages, statuses, new TicketAccessPolicy(), undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, forms);
      const mine = expectOk(await withForms.execute({ actor: customer(), ticketId }));
      expect(mine).toMatchObject({
        customFields: [{ fieldId: PROJECT, key: 'project', fill: 'MANUAL', value: 'Las Condes' }],
        editableCustomFields: [
          { fieldId: PROJECT, key: 'project', label: 'Obra', help: 'La obra afectada', type: 'TEXT', options: [], required: false },
          { fieldId: PLATFORM, key: 'platform', label: 'Plataforma', help: null, type: 'SELECT', options, required: false },
          { fieldId: REQUIRED, key: 'contract', label: 'Contrato', help: null, type: 'TEXT', options: [], required: true },
        ],
      });
      expect(Object.keys(expectOk(await withForms.execute({ actor: agent(ADA, 'AGENT', [TEAM]), ticketId })))).not.toContain('editableCustomFields');
      expect(expectOk(await get.execute({ actor: customer(), ticketId }))).toMatchObject({ editableCustomFields: [] }); // without the form, none
    });

    // ADR-0091 §6, ADR-0173 §5: internal marks; the agent reads them, the customer reads nothing of them.
    const MARK = '00000000-0000-7000-8000-00000000a0a1';
    it.each([
      ['the tags of the ticket', { tagIds: [MARK] }],
      ['the bulletin the ticket is linked to', { bulletinId: MARK }],
    ])('reads nothing of %s, which the agent reads by id', async (_, mark) => {
      const stored = (await tickets.findById(ticketId)).unwrap();
      expectOk(await tickets.save(Ticket.fromSnapshot({ ...stored.toSnapshot(), ...mark })));
      const mine = expectOk(await get.execute({ actor: customer(), ticketId }));
      for (const key of Object.keys(mark)) expect(Object.keys(mine)).not.toContain(key);
      expect(JSON.stringify(mine)).not.toContain(MARK);
      expect(expectOk(await get.execute({ actor: agent(ADA, 'AGENT', [TEAM]), ticketId }))).toMatchObject({ viewer: 'AGENT', ...mark });
    });

    // Golden rule 2: an internal note never reaches a customer-facing query, and nothing of it hints that it exists.
    it('learns nothing of the internal notes: not their text, not their count, not when the last activity was', async () => {
      const text = JSON.stringify(expectOk(await get.execute({ actor: customer(), ticketId })));
      for (const leaked of ['duplicated charge', 'INTERNAL', 'messageCount', 'lastMessageAt', 'assignee', 'ownerTeam', 'statusId', 'priority', 'HIGH', 'workflowVersion', SECRET_EMAIL, 'order-17', 'excerpt', 'originalSubject']) expect(text).not.toContain(leaked);
    });

    // ADR-0043: the customer reads the subject in their own words, never the help desk's rewrite (golden rule 2), and the category of the status, never its name or id.
    it('reads the subject they opened the ticket with, even after the help desk rewrote or cleared it', async () => {
      const ticket = (await tickets.findById(ticketId)).unwrap();
      expectOk(ticket.changeSubject('Billing: refund pending review', StatusCategory.OPEN, contexts.create({ actor: agent(ADA, 'AGENT', [TEAM]) })));
      expectOk(await tickets.save(ticket));
      const text = JSON.stringify(expectOk(await get.execute({ actor: customer(), ticketId })));
      expect(text).toContain('"subject":"Duplicate charge on my card"');
      expect(text).not.toContain('refund pending review');
    });

    it('reads the excerpt of their first message as the subject of a ticket opened without one', async () => {
      const ticket = (await tickets.findById(ticketId)).unwrap();
      expectOk(await tickets.save(Ticket.fromSnapshot({ ...ticket.toSnapshot(), originalSubject: null, subject: 'Rewritten by support' })));
      expect(expectOk(await get.execute({ actor: customer(), ticketId }))).toMatchObject({ subject: 'My invoice is wrong' });
    });

    // ADR-0053 §7: while the ticket is escalated the customer reads «En curso»: the statuses with the INTERNAL_REVIEW or PENDING_COMMUNICATION role, by role.
    it.each([['ON_HOLD'], ['OPEN']] as const)('reads OPEN while the ticket is in a status only the escalations move it into (%s), and the agent reads the real category', async (category) => {
      const ticket = (await tickets.findById(ticketId)).unwrap();
      expectOk(await tickets.save(Ticket.fromSnapshot({ ...ticket.toSnapshot(), state: { type: 'PRODUCT', statusId: ESCALATED, statusCategory: category, workflowVersion: 2 } })));
      statuses.set(PRODUCT, ESCALATED, category);
      statuses.setEscalationStatuses(PRODUCT, [ESCALATED]);
      expect(expectOk(await get.execute({ actor: customer(), ticketId }))).toMatchObject({ statusCategory: 'OPEN' });
      expect(expectOk(await get.execute({ actor: agent(ADA, 'AGENT', [TEAM]), ticketId }))).toMatchObject({ statusCategory: category });
    });

    it('reads the real category of any other status, ON_HOLD included', async () => {
      const ticket = (await tickets.findById(ticketId)).unwrap();
      expectOk(await tickets.save(Ticket.fromSnapshot({ ...ticket.toSnapshot(), state: { type: 'PRODUCT', statusId: PAUSED, statusCategory: 'ON_HOLD', workflowVersion: 2 } })));
      statuses.set(PRODUCT, PAUSED, 'ON_HOLD');
      statuses.setEscalationStatuses(PRODUCT, [ESCALATED]);
      expect(expectOk(await get.execute({ actor: customer(), ticketId }))).toMatchObject({ statusCategory: 'ON_HOLD' });
    });

    // ADR-0107 §15: «Resuelta el 24 oct». The date goes with the SOLVED label only.
    it('reads when a SOLVED ticket was solved, and no date while it is not solved', async () => {
      const SOLVED = '00000000-0000-7000-8000-0000000000c9';
      const solvedAt = new Date('2026-06-02T09:00:00.000Z');
      expect(expectOk(await get.execute({ actor: customer(), ticketId }))).not.toHaveProperty('solvedAt');
      const ticket = (await tickets.findById(ticketId)).unwrap();
      expectOk(await tickets.save(Ticket.fromSnapshot({ ...ticket.toSnapshot(), state: { type: 'PRODUCT', statusId: SOLVED, statusCategory: 'SOLVED', workflowVersion: 2 }, solvedAt })));
      statuses.set(PRODUCT, SOLVED, 'SOLVED');
      expect(expectOk(await get.execute({ actor: customer(), ticketId }))).toMatchObject({ statusCategory: 'SOLVED', solvedAt });
    });

    it('finds the ticket whatever the letter case of its id', async () => {
      expect(expectOk(await get.execute({ actor: customer(), ticketId: ticketId.toUpperCase() })).viewer).toBe('CONTACT');
    });

    /** A reply of ADA on the ticket, moved through its delivery up to `status`, saved. */
    const replyIn = async (status: 'SCHEDULED' | 'SENDING' | 'SENT' | 'FAILED' | 'CANCELLED', body: string, bodyFormat: 'PLAIN' | 'MARKDOWN' = 'PLAIN'): Promise<Message> => {
      const ctx = contexts.create({ actor: agent(ADA, 'AGENT', [TEAM]) });
      const reply = expectOk(Message.scheduleReply({ ticketId, productId: PRODUCT, agentId: ADA, body, bodyFormat, signature: 'Ada · Acme', senderName: 'Ada · Acme', sendAt: clock.now() }, ctx));
      if (status === 'CANCELLED') expectOk(reply.cancelDelivery(ADA, ctx));
      if (status !== 'SCHEDULED' && status !== 'CANCELLED') expectOk(reply.startSending());
      if (status === 'SENT') expectOk(reply.markDelivered(ctx));
      if (status === 'FAILED') expectOk(reply.markFailed('RECIPIENT_REJECTED', ctx));
      expectOk(await messages.save(reply));
      return reply;
    };

    it('sees a reply that was SENT as SUPPORT, without who wrote it', async () => {
      await replyIn('SENT', 'We fixed it');
      const view = expectOk(await get.execute({ actor: customer(), ticketId }));
      expect(view.viewer === 'CONTACT' && view.messages.map((m) => [m.author, m.body])).toEqual([['CUSTOMER', 'My invoice is wrong'], ['CUSTOMER', 'Any news?'], ['SUPPORT', 'We fixed it']]);
      expect(JSON.stringify(view)).not.toContain(ADA);
    });

    it('reads a markdown reply as its plain text, the widget showing no markup (ADR-0087 §8)', async () => {
      await replyIn('SENT', '## Listo\n\nLo **arreglamos**: [detalle](https://ejemplo.cl/x)', 'MARKDOWN');
      const view = expectOk(await get.execute({ actor: customer(), ticketId }));
      expect(view.viewer === 'CONTACT' && view.messages.at(-1)?.body).toBe('Listo\n\nLo arreglamos: detalle <https://ejemplo.cl/x>');
    });

    describe('the label of an image in the plain text of a markdown reply (ADR-0087 §7, §8)', () => {
      const FILE = '00000000-0000-7000-8000-0000000000f9';
      const readerWith = (settings: Pick<ReplySettingsDirectory, 'replySettingsFor'>, logger?: FakeAppLogger) =>
        new GetTicket(tickets, messages, statuses, new TicketAccessPolicy(), undefined, undefined, logger, undefined, undefined, undefined, undefined, settings);
      const sentWithImage = async (): Promise<void> => {
        const ctx = contexts.create({ actor: agent(ADA, 'AGENT', [TEAM]) });
        const reply = expectOk(Message.scheduleReply({ ticketId, productId: PRODUCT, agentId: ADA, body: `Mira ![logo](attachment:${FILE})`, bodyFormat: 'MARKDOWN', attachmentIds: [FILE], signature: null, senderName: 'Ada', sendAt: clock.now() }, ctx));
        expectOk(reply.startSending());
        expectOk(reply.markDelivered(ctx));
        expectOk(await messages.save(reply));
      };
      const lastBody = async (reader: GetTicket) => {
        const view = expectOk(await reader.execute({ actor: customer(), ticketId }));
        return view.viewer === 'CONTACT' ? view.messages.at(-1)?.body : undefined;
      };

      it.each([
        ['es', 'Mira [imagen: logo]'],
        ['en', 'Mira [image: logo]'],
      ] as const)('reads it in the language of the product (%s), as the e-mail does', async (customerLanguage, text) => {
        await sentWithImage();
        const settings = new FakeReplySettingsDirectory();
        settings.set(PRODUCT, 'Acme', { customerLanguage });

        expect(await lastBody(readerWith(settings))).toBe(text);
      });

      it('reads it in the default language when the settings fail to answer, which never takes the ticket down', async () => {
        await sentWithImage();
        const logger = new FakeAppLogger();

        expect(await lastBody(readerWith({ replySettingsFor: () => Promise.reject(new Error('down')) }, logger))).toBe('Mira [imagen: logo]');
        expect(logger.warnings.map((warning) => warning.event)).toEqual(['ticket_customer_language_unavailable']);
      });

      it('does not ask for the language of a thread without a markdown message', async () => {
        const replySettingsFor = vi.fn(() => Promise.resolve(None));
        expectOk(await readerWith({ replySettingsFor }).execute({ actor: customer(), ticketId }));

        expect(replySettingsFor).not.toHaveBeenCalled();
      });
    });

    it('reads a markdown reply with its format and its markdown, for a client that draws it (ADR-0087 §8, Phase 8d)', async () => {
      const markdown = '## Listo\n\nLo **arreglamos**: [detalle](https://ejemplo.cl/x)';
      await replyIn('SENT', markdown, 'MARKDOWN');
      const view = expectOk(await get.execute({ actor: customer(), ticketId }));
      expect(view.viewer === 'CONTACT' && view.messages.at(-1)).toMatchObject({ author: 'SUPPORT', body: 'Listo\n\nLo arreglamos: detalle <https://ejemplo.cl/x>', bodyFormat: 'MARKDOWN', markdown });
    });

    it('reads a reply whose file expired without its name: not in the plain text, not in the markdown (decision D1, ADR-0072 §8)', async () => {
      const FILE = '00000000-0000-7000-8000-0000000000f7';
      const ctx = () => contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
      const reply = expectOk(Message.scheduleReply({ ticketId, productId: PRODUCT, agentId: ADA, body: `Va [contrato-juan-perez.pdf](attachment:${FILE}) y ![contrato-juan-perez](attachment:${FILE}) firmado`, bodyFormat: 'MARKDOWN', signature: null, senderName: 'Ada', sendAt: clock.now(), attachmentIds: [FILE] }, ctx()));
      expectOk(reply.startSending());
      expectOk(reply.markDelivered(ctx()));
      expect(reply.forgetFiles(new Set([FILE]))).toBe('CHANGED');
      expectOk(await messages.save(reply));

      const view = expectOk(await get.execute({ actor: customer(), ticketId }));

      expect(view.viewer === 'CONTACT' && view.messages.at(-1)).toMatchObject({ author: 'SUPPORT', body: 'Va y firmado', bodyFormat: 'MARKDOWN', markdown: 'Va y firmado' });
      expect(JSON.stringify(view)).not.toContain('contrato-juan-perez');
    });

    it('reads a plain message with its format and no markdown', async () => {
      await replyIn('SENT', 'We **fixed** it');
      const view = expectOk(await get.execute({ actor: customer(), ticketId }));
      const last = view.viewer === 'CONTACT' ? view.messages.at(-1) : undefined;
      expect(last).toMatchObject({ body: 'We **fixed** it', bodyFormat: 'PLAIN' });
      expect(last).not.toHaveProperty('markdown');
    });

    it('lets the agents read the format of every message with its body as written (ADR-0087 §1)', async () => {
      const reply = await replyIn('SENT', 'Lo **arreglamos**', 'MARKDOWN');
      const view = expectOk(await get.execute({ actor: agent(ADA, 'AGENT', [TEAM]), ticketId }));
      const read = view.viewer === 'AGENT' ? view.messages : [];
      expect(read.find((m) => m.id === reply.id)).toMatchObject({ body: 'Lo **arreglamos**', bodyFormat: 'MARKDOWN' });
      expect(read[0]).toMatchObject({ bodyFormat: 'PLAIN' });
    });

    it.each(['SCHEDULED', 'SENDING', 'FAILED', 'CANCELLED'] as const)('never sees a reply that is %s: it has not reached them (golden rule 4)', async (status) => {
      await replyIn(status, 'Not yet for you');
      const text = JSON.stringify(expectOk(await get.execute({ actor: customer(), ticketId })));
      expect(text).not.toContain('Not yet for you');
    });

    it('tells the agents since when a reply waits for its channel (no mailbox, a disconnected one), and that one that does not wait does not', async () => {
      const waiting = await replyIn('SENDING', 'Waiting for the mailbox');
      const ctx = contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
      const stored = (await messages.findById(waiting.id)).unwrap();
      stored.waitForChannel(ctx, 3_600_000);
      expectOk(await messages.save(stored));
      const sent = await replyIn('SENT', 'Gone');

      const view = expectOk(await get.execute({ actor: agent(ADA, 'AGENT', [TEAM]), ticketId }));
      const replies = view.viewer === 'AGENT' ? view.messages : [];
      expect(replies.find((m) => m.id === waiting.id)?.reply).toMatchObject({ status: 'SENDING', waitingForChannelSince: clock.now() });
      expect(replies.find((m) => m.id === sent.id)?.reply).toMatchObject({ waitingForChannelSince: null });
    });

    it('lets the agents read every reply with its delivery, the signature it leaves with included', async () => {
      const reply = await replyIn('FAILED', 'Bounced');
      const view = expectOk(await get.execute({ actor: agent(ADA, 'AGENT', [TEAM]), ticketId }));
      expect(view.viewer === 'AGENT' && view.messages.find((m) => m.id === reply.id)).toMatchObject({
        visibility: 'PUBLIC',
        author: { type: 'AGENT', id: ADA },
        reply: { status: 'FAILED', sendAt: clock.now(), sentAt: null, failureReason: 'RECIPIENT_REJECTED', signature: 'Ada · Acme' },
      });
    });

    it('tells the agents where the signature of a customer e-mail starts and which file each inline image marker stands for (ADR-0073)', async () => {
      const LOGO = '00000000-0000-7000-8000-0000000000f2';
      const body = 'Hola\n-- \nJane\n[image: Logo]';
      const email = { messageId: 'signed@mail.example.org', senderAuthenticated: true, quoteStart: null, truncated: false, rejectedAttachments: [], signatureStart: 5, inlineImages: [{ start: 14, length: 13, attachmentId: LOGO }] };
      const stored = expectOk(Message.customerMessage({ ticketId, productId: PRODUCT, contactId: JANE, body, email, attachmentIds: [LOGO] }, contexts.create({ actor: customer() })));
      expectOk(await messages.save(stored));
      const view = expectOk(await get.execute({ actor: agent(ADA, 'AGENT', [TEAM]), ticketId }));
      expect(view.viewer === 'AGENT' && view.messages.find((m) => m.id === stored.id)?.email).toEqual({
        senderAuthenticated: true, quoteStart: null, truncated: false, rejectedAttachments: [], signatureStart: 5, inlineImages: [{ start: 14, length: 13, attachmentId: LOGO }],
      });
    });

    it('tells the agents where the messages a customer e-mail quotes stand (ADR-0167)', async () => {
      const body = 'Hola\nEl lun, Ana escribió:\n> uno';
      const quotedMessages = [{ start: 5, length: body.length - 5, textStart: 27, depth: 1, author: { start: 13, length: 3 }, date: null }];
      const email = { messageId: 'quoting@mail.example.org', senderAuthenticated: true, quoteStart: 5, truncated: false, rejectedAttachments: [], quotedMessages };
      const stored = expectOk(Message.customerMessage({ ticketId, productId: PRODUCT, contactId: JANE, body, email }, contexts.create({ actor: customer() })));
      expectOk(await messages.save(stored));
      const view = expectOk(await get.execute({ actor: agent(ADA, 'AGENT', [TEAM]), ticketId }));
      expect(view.viewer === 'AGENT' && view.messages.find((m) => m.id === stored.id)?.email).toMatchObject({ quoteStart: 5, quotedMessages });
    });

    it('tells the agents where the links of a body stand (ADR-0108 §4), and none for a message without them', async () => {
      const body = 'Usa el enlace <https://acme.example.com/r>';
      const link = { start: 7, length: 6, hiddenStart: 13, hiddenLength: 29, href: 'https://acme.example.com/r' };
      const email = { messageId: 'linked@mail.example.org', senderAuthenticated: true, quoteStart: null, truncated: false, rejectedAttachments: [], links: [link] };
      const stored = expectOk(Message.customerMessage({ ticketId, productId: PRODUCT, contactId: JANE, body, email }, contexts.create({ actor: customer() })));
      expectOk(await messages.save(stored));
      const view = expectOk(await get.execute({ actor: agent(ADA, 'AGENT', [TEAM]), ticketId }));
      if (view.viewer !== 'AGENT') throw new Error('an agent reads the agents view');
      expect(view.messages.find((m) => m.id === stored.id)?.links).toEqual([link]);
      expect(view.messages.filter((m) => m.id !== stored.id).every((m) => m.links?.length === 0)).toBe(true);
    });

    it('tells the agents where the tables of a body stand (ADR-0137 §5), and none for a message without them', async () => {
      const body = 'Hola\n\na   b\n1   2\n\nGracias';
      const table = { start: 6, length: 11 };
      const email = { messageId: 'tabled@mail.example.org', senderAuthenticated: true, quoteStart: null, truncated: false, rejectedAttachments: [], tables: [table] };
      const stored = expectOk(Message.customerMessage({ ticketId, productId: PRODUCT, contactId: JANE, body, email }, contexts.create({ actor: customer() })));
      expectOk(await messages.save(stored));
      const view = expectOk(await get.execute({ actor: agent(ADA, 'AGENT', [TEAM]), ticketId }));
      if (view.viewer !== 'AGENT') throw new Error('an agent reads the agents view');
      expect(view.messages.find((m) => m.id === stored.id)?.tables).toEqual([table]);
      expect(view.messages.filter((m) => m.id !== stored.id).every((m) => m.tables?.length === 0)).toBe(true);
    });

    // ADR-0061 §4: the agents read why a reply bounced (a code, never the report's text) and when its delivery was last reported delayed.
    it('tells the agents the code of a bounced reply and when the delivery of a sent one was last reported delayed, and null for any other reply', async () => {
      const ctx = contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'email-delivery-report' } });
      const reported = async (body: string, report: (reply: Message) => unknown): Promise<Message> => {
        const stored = (await messages.findById((await replyIn('SENT', body)).id)).unwrap();
        expect(report(stored)).toEqual({ applied: true });
        expectOk(await messages.save(stored));
        return stored;
      };
      const reportedAt = new Date('2026-06-01T13:00:00.000Z');
      const bounced = await reported('Bounced', (reply) => reply.bounce({ code: 'MAILBOX_FULL', sendNumber: 1, contactId: JANE }, ctx));
      const delayed = await reported('Delayed', (reply) => reply.noteDeliveryDelayed(reportedAt, 1));
      const failed = await replyIn('FAILED', 'Rejected');

      const view = expectOk(await get.execute({ actor: agent(ADA, 'AGENT', [TEAM]), ticketId }));
      const replyOf = (id: string) => (view.viewer === 'AGENT' ? view.messages.find((m) => m.id === id)?.reply : undefined);
      expect(replyOf(bounced.id)).toMatchObject({ status: 'FAILED', failureReason: 'BOUNCED', bounceCode: 'MAILBOX_FULL', deliveryDelayedAt: null });
      expect(replyOf(delayed.id)).toMatchObject({ status: 'SENT', bounceCode: null, deliveryDelayedAt: reportedAt });
      expect(replyOf(failed.id)).toMatchObject({ failureReason: 'RECIPIENT_REJECTED', bounceCode: null, deliveryDelayedAt: null });
    });

    it('tells the agents which reply asks for the missing fields (ADR-0145 §8), never the id of its request, and the customer nothing of it', async () => {
      const ctx = contexts.create({ actor: agent(ADA, 'AGENT', [TEAM]) });
      const asking = expectOk(Message.scheduleReply({ ticketId, productId: PRODUCT, agentId: ADA, body: 'We miss two details', signature: null, senderName: 'Ada', sendAt: clock.now(), requestMissingFields: true }, ctx));
      expectOk(asking.startSending());
      expectOk(asking.markDelivered(ctx));
      expectOk(await messages.save(asking));
      const own = await replyIn('SENT', 'Mine');

      const view = expectOk(await get.execute({ actor: agent(ADA, 'AGENT', [TEAM]), ticketId }));
      const replyOf = (id: string) => (view.viewer === 'AGENT' ? view.messages.find((m) => m.id === id)?.reply : undefined);
      expect(replyOf(asking.id)).toMatchObject({ status: 'SENT', requestMissingFields: true });
      expect(replyOf(own.id)).not.toHaveProperty('requestMissingFields');
      expect(JSON.stringify(view)).not.toContain(asking.fieldRequestId);
      const customers = JSON.stringify(expectOk(await get.execute({ actor: customer(), ticketId })));
      expect(customers).toContain('We miss two details');
      expect(customers).not.toContain('requestMissingFields');
    });

    // ADR-0076 §5: a reply of a common reply is undone with the others, so the agents are told which common reply holds it (its id only).
    it('tells the agents the common reply a reply belongs to, and null for any other reply', async () => {
      const COMMON_REPLY = '00000000-0000-7000-8000-0000000000f9';
      const ctx = contexts.create({ actor: agent(ADA, 'AGENT', [TEAM]) });
      const held = expectOk(Message.scheduleReply({ ticketId, productId: PRODUCT, agentId: ADA, body: 'Fixed', signature: null, senderName: 'Ada', sendAt: clock.now(), heldBy: { commonReplyId: COMMON_REPLY, until: clock.now() } }, ctx));
      expectOk(await messages.save(held));
      const own = await replyIn('SCHEDULED', 'Mine');

      const view = expectOk(await get.execute({ actor: agent(ADA, 'AGENT', [TEAM]), ticketId }));
      const replyOf = (id: string) => (view.viewer === 'AGENT' ? view.messages.find((m) => m.id === id)?.reply : undefined);
      expect(replyOf(held.id)).toMatchObject({ status: 'SCHEDULED', commonReplyId: COMMON_REPLY });
      expect(replyOf(own.id)).toMatchObject({ status: 'SCHEDULED', commonReplyId: null });
    });
  });

  // ADR-0061 §8: the panel warns that the contact's address bounced, with the date and the code, never the address (the agent does not see it, ADR-0057).
  describe('the bounced-address flag of the contact', () => {
    const bouncedAt = new Date('2026-05-31T08:00:00.000Z');
    const flags = (flagged: ReadonlySet<string>) => ({
      asked: [] as string[],
      addressBounceOf(contactId: string) {
        this.asked.push(contactId);
        return Promise.resolve(flagged.has(contactId) ? Some({ bouncedAt, code: 'UNKNOWN_RECIPIENT' as const }) : None);
      },
    });
    const readerWith = (bounces: { addressBounceOf: (contactId: string) => Promise<Option<{ bouncedAt: Date; code: 'UNKNOWN_RECIPIENT' }>> }, logger = new FakeAppLogger()) =>
      new GetTicket(tickets, messages, statuses, new TicketAccessPolicy(), undefined, undefined, logger, undefined, undefined, { addressBounceOf: (contactId: string) => bounces.addressBounceOf(contactId), snapshotOf: () => Promise.resolve(None) });

    it('shows the agents the date and the code of the flag of the ticket\'s contact, and never its address', async () => {
      const bounces = flags(new Set([JANE]));
      const view = expectOk(await readerWith(bounces).execute({ actor: agent(ADA, 'AGENT', [TEAM]), ticketId }));
      expect(view.viewer === 'AGENT' && view.contact).toEqual({ contactId: JANE, displayName: 'Jane Doe', companyId: COMPANY, addressBounce: { bouncedAt, code: 'UNKNOWN_RECIPIENT' } });
      expect(bounces.asked).toEqual([JANE]);
      expect(JSON.stringify(view)).not.toContain(SECRET_EMAIL);
    });

    it('leaves the flag out for a contact without one, and never asks for the customer\'s own view', async () => {
      const bounces = flags(new Set());
      const view = expectOk(await readerWith(bounces).execute({ actor: agent(ADA, 'AGENT', [TEAM]), ticketId }));
      expect(view.viewer === 'AGENT' && view.contact).toEqual({ contactId: JANE, displayName: 'Jane Doe', companyId: COMPANY });
      const flagged = flags(new Set([JANE]));
      expect(JSON.stringify(expectOk(await readerWith(flagged).execute({ actor: customer(), ticketId })))).not.toContain('addressBounce');
      expect(flagged.asked).toEqual([]);
    });

    it('still shows the ticket when the contacts context fails to answer: the flag is left out and the failure logged with the ticket id', async () => {
      const logger = new FakeAppLogger();
      const view = expectOk(await readerWith({ addressBounceOf: () => Promise.reject(new Error('contacts unavailable')) }, logger).execute({ actor: agent(ADA, 'AGENT', [TEAM]), ticketId }));
      expect(view.viewer === 'AGENT' && view.contact).not.toHaveProperty('addressBounce');
      expect(logger.warnings.at(-1)).toEqual({ event: 'ticket_contact_bounce_unavailable', fields: { ticketId } });
    });
  });

  // ADR-0048 §4: a person in copy who answers the customer's e-mail writes with their own contact as author; the panel names them, never the ticket's contact.
  describe('a customer message written by someone who is not the ticket\'s contact', () => {
    const JOHN_EMAIL = 'john.roe@acme.example.com';
    const directory = (names: Readonly<Record<string, string>>) => ({
      asked: [] as string[],
      addressBounceOf: () => Promise.resolve(None),
      snapshotOf(contactId: string) {
        this.asked.push(contactId);
        const displayName = names[contactId];
        return Promise.resolve(displayName === undefined ? None : Some({ displayName, email: JOHN_EMAIL, companyId: null }));
      },
    });
    const readerWith = (contacts: ReturnType<typeof directory> | { addressBounceOf: () => Promise<Option<never>>; snapshotOf: () => Promise<never> }, logger = new FakeAppLogger()) =>
      new GetTicket(tickets, messages, statuses, new TicketAccessPolicy(), undefined, undefined, logger, undefined, undefined, contacts);
    const emailFromJohn = async (): Promise<string> => {
      const policy = new TicketAccessPolicy();
      const add = new AddCustomerMessage(tickets, messages, statuses, policy, new InMemoryUnitOfWork(), contexts, new FakeWorkflowDirectory(), new FakeAppLogger(), followUpPorts(ids), slaKeeper());
      clock.advance({ minutes: 5 });
      const added = await add.receiveEmail({
        ctx: contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'email-intake' } }),
        contactId: JOHN,
        ticketId,
        body: 'I am in copy: it was charged twice to me too',
        email: { messageId: 'reply-from-john@mail.example.com', senderAuthenticated: true, quoteStart: null, truncated: false, rejectedAttachments: [], signatureStart: null, inlineImages: [] },
        files: { attachmentIds: [], link: () => Promise.resolve() },
      });
      return expectOk(added).messageId;
    };

    it('names its author by their own name, and never by an address', async () => {
      const johnMessageId = await emailFromJohn();
      const contacts = directory({ [JOHN]: 'John Roe' });
      const view = expectOk(await readerWith(contacts).execute({ actor: agent(ADA, 'AGENT', [TEAM]), ticketId }));
      const thread = view.viewer === 'AGENT' ? view.messages : [];
      expect(thread.find((message) => message.id === johnMessageId)).toMatchObject({ author: { type: 'CONTACT', id: JOHN }, authorName: 'John Roe' });
      expect(thread.filter((message) => message.id !== johnMessageId).map((message) => message.authorName)).toEqual([undefined, undefined, undefined]);
      expect(contacts.asked).toEqual([JOHN]);
      expect(JSON.stringify(view)).not.toContain(JOHN_EMAIL);
    });

    it('asks no name when every customer message is the ticket\'s contact\'s, who is named by the ticket', async () => {
      const contacts = directory({ [JOHN]: 'John Roe' });
      const view = expectOk(await readerWith(contacts).execute({ actor: agent(ADA, 'AGENT', [TEAM]), ticketId }));
      expect(view.viewer === 'AGENT' && view.messages.map((message) => message.authorName)).toEqual([undefined, undefined, undefined]);
      expect(contacts.asked).toEqual([]);
    });

    it('still shows the ticket when the contacts context fails to answer: the name is left out and the failure logged with the ticket id', async () => {
      await emailFromJohn();
      const logger = new FakeAppLogger();
      const failing = { addressBounceOf: () => Promise.resolve(None), snapshotOf: () => Promise.reject(new Error('contacts unavailable')) };
      const view = expectOk(await readerWith(failing, logger).execute({ actor: agent(ADA, 'AGENT', [TEAM]), ticketId }));
      expect(view.viewer === 'AGENT' && view.messages.map((message) => message.authorName)).toEqual([undefined, undefined, undefined, undefined]);
      expect(logger.warnings.at(-1)).toEqual({ event: 'ticket_message_authors_unavailable', fields: { ticketId } });
    });
  });

  // ADR-0085 §4: the panel reviews automation rules when automatic changes of the ticket reached the limit.
  describe('the automation change limit flag', () => {
    const readerWith = (limitReached: (ticketId: string) => Promise<boolean>, logger = new FakeAppLogger()) =>
      new GetTicket(tickets, messages, statuses, new TicketAccessPolicy(), undefined, undefined, logger, undefined, undefined, undefined, { limitReached });

    it('shows agents the flag when the limit was reached, and never on the customer view', async () => {
      const asked: string[] = [];
      const view = expectOk(await readerWith((id) => { asked.push(id); return Promise.resolve(true); }).execute({ actor: agent(ADA, 'AGENT', [TEAM]), ticketId }));
      expect(view.viewer === 'AGENT' && view.reviewAutomationRules).toBe(true);
      expect(asked).toEqual([ticketId]);
      expect(JSON.stringify(expectOk(await readerWith(() => Promise.resolve(true)).execute({ actor: customer(), ticketId })))).not.toContain('reviewAutomationRules');
    });

    it('leaves the flag out when the limit was not reached', async () => {
      const view = expectOk(await readerWith(() => Promise.resolve(false)).execute({ actor: agent(ADA, 'AGENT', [TEAM]), ticketId }));
      expect(view.viewer === 'AGENT' && view.reviewAutomationRules).toBeUndefined();
    });

    it('still shows the ticket when the tally fails to answer: the flag is left out and the failure logged', async () => {
      const logger = new FakeAppLogger();
      const view = expectOk(await readerWith(() => Promise.reject(new Error('tally unavailable')), logger).execute({ actor: agent(ADA, 'AGENT', [TEAM]), ticketId }));
      expect(view.viewer === 'AGENT' && view.reviewAutomationRules).toBeUndefined();
      expect(logger.warnings.at(-1)).toEqual({ event: 'ticket_automation_limit_unavailable', fields: { ticketId } });
    });
  });

  describe('an agent that sees the ticket', () => {
    it.each([
      ['an AGENT of the owner team', agent(ADA, 'AGENT', [TEAM])],
      ['a SUPERVISOR outside the owner team', agent(GRACE, 'SUPERVISOR', [])],
      ['a PRODUCT_ADMIN outside the owner team', agent(GRACE, 'PRODUCT_ADMIN', [])],
    ])('%s sees the ticket, its status category, the requester without an address, and every message with its visibility', async (_, actor) => {
      const view = expectOk(await get.execute({ actor, ticketId }));
      expect(view).toEqual({
        viewer: 'AGENT',
        id: ticketId,
        number: 'IBU-1042',
        productId: PRODUCT,
        ownerTeamId: TEAM,
        assigneeId: null,
        statusId: STATUS,
        statusCategory: 'OPEN',
        workflowVersion: 2,
        priority: 'HIGH',
        topicId: TOPIC,
        source: 'API',
        contact: { contactId: JANE, displayName: 'Jane Doe', companyId: COMPANY },
        createdAt: new Date('2026-06-01T12:00:00.000Z'),
        lastMessageAt: new Date('2026-06-01T12:10:00.000Z'),
        messageCount: 3,
        subject: 'Duplicate charge on my card', // ADR-0039: for the help desk
        originalSubject: 'Duplicate charge on my card', // ADR-0043: what the customer reads, so the panel can tell when the two differ
        excerpt: 'My invoice is wrong',
        discard: null,
        satisfactionSurveySuppressed: false,
        tagIds: [],
        bulletinId: null, // ADR-0173 §5: linked to no bulletin
        groupId: null, // ADR-0116 §8: no group: the ticket did not enter through one
        aliasLabel: null,
        systemContext: null, // ADR-0118 §8: opened without one
        customFields: [], // ADR-0118 §3: opened without values
        messages: [
          { id: openingMessageId, visibility: 'PUBLIC', author: { type: 'CONTACT', id: JANE }, body: 'My invoice is wrong', bodyFormat: 'PLAIN', createdAt: new Date('2026-06-01T12:00:00.000Z'), reply: null, attachments: [], email: null, links: [], tables: [] },
          { id: expect.any(String), visibility: 'INTERNAL', author: { type: 'AGENT', id: ADA }, body: 'Looks like a duplicated charge', bodyFormat: 'PLAIN', createdAt: new Date('2026-06-01T12:05:00.000Z'), reply: null, attachments: [], email: null, links: [], tables: [] },
          { id: expect.any(String), visibility: 'PUBLIC', author: { type: 'CONTACT', id: JANE }, body: 'Any news?', bodyFormat: 'PLAIN', createdAt: new Date('2026-06-01T12:10:00.000Z'), reply: null, attachments: [], email: null, links: [], tables: [] },
        ],
      });
      expect(JSON.stringify(view)).not.toContain(SECRET_EMAIL); // not even the agent reads the address here: golden rule 7, minimal personal data
    });
  });

  // ADR-0110 §5: a requester message an agent wrote on an internal request shows that agent, beside the requester contact that stays its author.
  it('shows the agent who signed a requester message, and only on that message', async () => {
    const signed = expectOk(Message.customerMessage({ ticketId, productId: PRODUCT, contactId: JANE, body: 'From the origin side', writtenByAgentId: GRACE }, contexts.create({ actor: agent(GRACE, 'AGENT', [TEAM]) })));
    expectOk(await messages.save(signed));
    const view = expectOk(await get.execute({ actor: agent(ADA, 'AGENT', [TEAM]), ticketId }));
    if (view.viewer !== 'AGENT') throw new Error('an agent reads the agent view');
    expect(view.messages.map((m) => [m.author, m.writtenByAgentId])).toEqual([
      [{ type: 'CONTACT', id: JANE }, undefined],
      [{ type: 'AGENT', id: ADA }, undefined],
      [{ type: 'CONTACT', id: JANE }, undefined],
      [{ type: 'CONTACT', id: JANE }, GRACE],
    ]);
    expect(Object.keys(view.messages[0] ?? {})).not.toContain('writtenByAgentId');
  });

  // ADR-0191 §4: the figures of an erased ticket stay, and the agent reads why there is nothing else.
  it('tells the agent when the data of the person of a ticket was erased', async () => {
    const erasedAt = new Date('2027-01-09T12:00:00.000Z');
    const snapshot = (await tickets.findById(ticketId)).unwrap().toSnapshot();
    const erased = Ticket.fromSnapshot({ ...snapshot, id: ids.next(), number: 'IBU-2001', externalId: null, erasedAt, version: 0 });
    expectOk(await tickets.save(erased));
    expect(expectOk(await get.execute({ actor: agent(ADA, 'AGENT', [TEAM]), ticketId: erased.id }))).toMatchObject({ viewer: 'AGENT', erasedAt });
    expect(expectOk(await get.execute({ actor: agent(ADA, 'AGENT', [TEAM]), ticketId }))).not.toHaveProperty('erasedAt');
  });

  // ADR-0191 §5: the data are there and nobody uses them: the agent reads that they are frozen, and the privacy officer reads them whole.
  describe('a frozen ticket', () => {
    const frozenAt = new Date('2027-01-09T12:00:00.000Z');
    const officer = { ...agent(ADA, 'AGENT', [TEAM]), privacyOfficer: true } as ActorRef;
    const freeze = async (): Promise<string> => {
      const snapshot = (await tickets.findById(ticketId)).unwrap().toSnapshot();
      const frozen = Ticket.fromSnapshot({
        ...snapshot, id: ids.next(), number: 'IBU-2002', externalId: 'zendesk:12345', importedFrom: 'ZENDESK', subject: 'Jane owes us', originalSubject: 'I am Jane', systemContext: { sourcePage: { url: 'https://app.test/jane', title: null }, browser: null, os: null, viewport: null, language: null, widgetVersion: null },
        customFields: [{ fieldId: TOPIC, key: 'who', type: 'TEXT', fill: 'MANUAL', value: 'Jane' }], frozenAt, version: 0,
      });
      expectOk(await tickets.save(frozen));
      const words = [
        expectOk(Message.customerMessage({ ticketId: frozen.id, productId: PRODUCT, contactId: JANE, body: 'I am Jane Doe' }, contexts.create({ actor: agent(ADA, 'AGENT', [TEAM]) }))),
        expectOk(Message.internalNote({ ticketId: frozen.id, productId: PRODUCT, agentId: ADA, body: 'Jane called again' }, contexts.create({ actor: agent(ADA, 'AGENT', [TEAM]) }))),
      ];
      for (const word of words) expectOk(await messages.save(word));
      return frozen.id;
    };

    it('shows an agent its figures and nothing of its person', async () => {
      const id = await freeze();
      const view = expectOk(await get.execute({ actor: agent(ADA, 'AGENT', [TEAM]), ticketId: id }));
      expect(view).toMatchObject({
        viewer: 'AGENT', id, number: 'IBU-2002', frozenAt, contentWithheld: true, subject: null, originalSubject: null, excerpt: '', systemContext: null, customFields: [], messages: [],
        contact: { contactId: '00000000-0000-7000-8000-000000000000', companyId: null },
      });
      expect(JSON.stringify(view)).not.toMatch(/Jane|12345|zendesk/i);
      expect(view).not.toHaveProperty('importedFrom');
      expect(view).toHaveProperty('messageCount', (await tickets.findById(id)).unwrap().toSnapshot().messageCount); // a figure
    });

    it('shows the privacy officer all of it, and that it is frozen', async () => {
      const view = expectOk(await get.execute({ actor: officer, ticketId: await freeze() }));
      expect(view).toMatchObject({ viewer: 'AGENT', frozenAt, subject: 'Jane owes us', externalNumber: '12345', contact: { contactId: JANE }, customFields: [{ value: 'Jane' }], messages: [{ body: 'I am Jane Doe' }, { body: 'Jane called again' }] });
      expect(view).not.toHaveProperty('contentWithheld');
    });

    it('reads none of its messages, with its thread either', async () => {
      const id = await freeze();
      const read = vi.spyOn(messages, 'findByTicket');
      const { view, thread } = expectOk(await get.readWithThread({ actor: agent(ADA, 'AGENT', [TEAM]), ticketId: id }));
      expect([thread, view.messages]).toEqual([[], []]);
      expect(read).not.toHaveBeenCalled();
    });

    it('still shows its person what they wrote', async () => {
      const view = expectOk(await get.execute({ actor: customer(), ticketId: await freeze() }));
      expect(view).toMatchObject({ viewer: 'CONTACT', messages: [{ body: 'I am Jane Doe' }] });
      expect(view).not.toHaveProperty('frozenAt');
    });

    it('says nothing of it on any other ticket', async () => {
      const view = expectOk(await get.execute({ actor: agent(ADA, 'AGENT', [TEAM]), ticketId }));
      expect(view).not.toHaveProperty('frozenAt');
      expect(view).not.toHaveProperty('contentWithheld');
    });
  });

  // ADR-0078 §5: an imported ticket shows the agent where it came from and the number it had there («Zendesk #12345»); the customer reads nothing of it.
  describe('an imported ticket', () => {
    /** A copy of the ticket as the import keeps one; `asImport: false` is a ticket a product opened with a key that only looks like one. */
    const imported = async (asImport = true): Promise<string> => {
      const snapshot = (await tickets.findById(ticketId)).unwrap().toSnapshot();
      const copy = Ticket.fromSnapshot({ ...snapshot, id: ids.next(), number: 'IBU-2000', source: asImport ? 'EMAIL' : 'API', ...(asImport ? { importedFrom: 'ZENDESK' as const } : {}), externalId: 'zendesk:12345', version: 0 });
      expectOk(await tickets.save(copy));
      return copy.id;
    };

    it('tells the agent the help desk it came from and its number there, never the stored key', async () => {
      const view = expectOk(await get.execute({ actor: agent(ADA, 'AGENT', [TEAM]), ticketId: await imported() }));
      expect(view).toMatchObject({ viewer: 'AGENT', importedFrom: 'ZENDESK', externalNumber: '12345' });
      expect(JSON.stringify(view)).not.toContain('zendesk:12345');
    });

    it('tells nothing of it for a ticket a product opened with a key that looks like one', async () => {
      const view = expectOk(await get.execute({ actor: agent(ADA, 'AGENT', [TEAM]), ticketId: await imported(false) }));
      expect(view).not.toHaveProperty('importedFrom');
      expect(view).not.toHaveProperty('externalNumber');
    });

    it('tells the customer nothing of where it came from', async () => {
      const view = expectOk(await get.execute({ actor: customer(), ticketId: await imported() }));
      expect(JSON.stringify(view)).not.toMatch(/ZENDESK|12345|importedFrom|externalNumber/);
    });
  });

  // ADR-0024: a discarded ticket is in no workflow, so there is no status to show: the agent reads the one it had, and why and when it was discarded.
  describe('a discarded ticket', () => {
    const discard = async (): Promise<void> => {
      const ticket = (await tickets.findById(ticketId)).unwrap();
      clock.advance({ minutes: 1 });
      expectOk(ticket.discard('SPAM', contexts.create({ actor: agent(ADA, 'AGENT', [TEAM]) })));
      expectOk(await tickets.save(ticket));
    };

    it('shows the agent that it was discarded, why and when, with the status it had and its category', async () => {
      await discard();
      const view = expectOk(await get.execute({ actor: agent(ADA, 'AGENT', [TEAM]), ticketId }));
      expect(view).toMatchObject({ viewer: 'AGENT', statusId: STATUS, statusCategory: 'NEW', workflowVersion: 2, discard: { reason: 'SPAM', discardedAt: clock.now() } }); // the status and category it had when it was discarded
    });

    it('keeps showing the customer their ticket and its PUBLIC messages, and nothing of the discard (they are not told)', async () => {
      await discard();
      const view = expectOk(await get.execute({ actor: customer(), ticketId }));
      expect(view.viewer).toBe('CONTACT');
      expect(view).toMatchObject({ statusCategory: 'NEW' }); // the category it had: the customer learns nothing of the discard
      expect(JSON.stringify(view)).not.toMatch(/discard|SPAM|reason/i);
    });
  });

  // R4: a ticket without the category of a status (in triage) never reaches a customer (the policy), and if it ever did the read answers "not found", typed, not a fault.
  it('answers "not found" to a customer for a ticket with no status category, instead of failing', async () => {
    const triage = Ticket.fromSnapshot({ ...(await tickets.findById(ticketId)).unwrap().toSnapshot(), id: ids.next(), number: 'TRI-1', productId: null, ownerTeamId: null, state: { type: 'PENDING_TRIAGE' }, version: 0 });
    expectOk(await tickets.save(triage));
    const lenient = { ...new TicketAccessPolicy(), viewerOf: () => Some('CONTACT' as const) } as unknown as TicketAccessPolicy;
    expectErr(await new GetTicket(tickets, messages, statuses, lenient).execute({ actor: customer(), ticketId: triage.id }), TicketNotFoundError);
  });

  describe('whoever else asks is told the ticket does not exist', () => {
    it.each<[string, ActorRef]>([
      ['another contact', customer(JOHN)],
      ['the same contact in another product', customer(JANE, OTHER_PRODUCT)],
      ['a member of another team without a role in the product', agent(GRACE, null, [SPECIALISTS])],
      ['a platform admin without a membership', agent(GRACE, null, [], { tenantAdmin: true })],
      ['an AGENT of another product', agent(GRACE, 'AGENT', [TEAM], { productId: OTHER_PRODUCT })],
      ['a service, even with tickets:read', { type: 'SERVICE', tenantId: TEST_TENANT_ID, productId: PRODUCT, apiKeyId: '00000000-0000-7000-8000-0000000000a9', scopes: ['tickets:read'] }],
      ['an integration of the product (ADR-0126 §2: it reads nothing)', { type: 'INTEGRATION', tenantId: TEST_TENANT_ID, integration: 'LINEAR', productId: PRODUCT, connectionId: '00000000-0000-7000-8000-00000000c0c1' }],
      ['the system', { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'scheduler' }],
    ])('%s', async (_, actor) => {
      expectErr(await get.execute({ actor, ticketId }), TicketNotFoundError);
    });

    it.each([['an unknown ticket', '00000000-0000-7000-8000-0000000000ff'], ['an id that is not a UUID', 'IBU-1042']])('%s', async (_, id) => {
      expect(expectErr(await get.execute({ actor: customer(), ticketId: id }), TicketNotFoundError).code).toBe('TICKET_NOT_FOUND');
    });
  });

  // ADR-0055 §6: every team an escalation of the ticket passed through reads it, read-only and without the customer's address; nobody else gains anything.
  describe('a specialist reads the ticket through an escalation of their team', () => {
    const escalatedTo = (teams: readonly string[]) => ({ teamsOf: () => Promise.resolve(teams), ticketsEscalatedTo: () => Promise.resolve(new Set<string>()) });

    it('reads the agent view, marked as reached through an escalation, with every message and no address', async () => {
      const reader = new GetTicket(tickets, messages, statuses, new TicketAccessPolicy(), undefined, undefined, undefined, escalatedTo([SPECIALISTS]));
      const view = expectOk(await reader.execute({ actor: agent(GRACE, 'AGENT', [SPECIALISTS]), ticketId }));
      expect(view).toMatchObject({ viewer: 'AGENT', id: ticketId, escalationAccess: true });
      expect(JSON.stringify(view)).not.toContain(SECRET_EMAIL);
      const helpDesk = expectOk(await reader.execute({ actor: agent(ADA, 'AGENT', [TEAM]), ticketId }));
      expect(helpDesk).not.toHaveProperty('escalationAccess');
    });

    it.each<[string, ActorRef, readonly string[]]>([
      ['a member of the team without a role in the product', agent(GRACE, 'AGENT', [SPECIALISTS], { productId: OTHER_PRODUCT }), [SPECIALISTS]],
      ['a customer', customer(JOHN), [SPECIALISTS]],
    ])('still tells %s the ticket does not exist', async (_, actor, teams) => {
      expectErr(await new GetTicket(tickets, messages, statuses, new TicketAccessPolicy(), undefined, undefined, undefined, escalatedTo(teams)).execute({ actor, ticketId }), TicketNotFoundError);
    });
  });

  // ADR-0063 §1: every agent with a role in the product reads the ticket; one who does not work it reads it as a specialist does, marked so the panel knows.
  describe('an agent of the product who does not work the ticket', () => {
    it('reads the agent view, every message included and no address, marked with productAccess', async () => {
      const view = expectOk(await get.execute({ actor: agent(GRACE, 'AGENT', [SPECIALISTS]), ticketId }));
      expect(view).toMatchObject({ viewer: 'AGENT', id: ticketId, productAccess: true });
      expect(view).not.toHaveProperty('escalationAccess');
      expect(view.viewer === 'AGENT' && view.messages.map((message) => message.visibility)).toEqual(expect.arrayContaining(['PUBLIC']));
      expect(JSON.stringify(view)).not.toContain(SECRET_EMAIL);
    });

    it('is marked as a specialist, not as an agent of the product, when an escalation of the ticket passed through their team', async () => {
      const reader = new GetTicket(tickets, messages, statuses, new TicketAccessPolicy(), undefined, undefined, undefined, { teamsOf: () => Promise.resolve([SPECIALISTS]), ticketsEscalatedTo: () => Promise.resolve(new Set<string>()) });
      const view = expectOk(await reader.execute({ actor: agent(GRACE, 'AGENT', [SPECIALISTS]), ticketId }));
      expect(view).toMatchObject({ escalationAccess: true });
      expect(view).not.toHaveProperty('productAccess');
    });

    // ADR-0063 §7: the current assignee works the ticket, so the panel offers them notes, attachments, transitions and splits; never the reply.
    const assignTo = async (agentId: string): Promise<void> => {
      const ticket = (await tickets.findById(ticketId)).unwrap();
      expectOk(ticket.assign(agentId, StatusCategory.OPEN, contexts.create({ actor: agent(ADA, 'AGENT', [TEAM]) })));
      expectOk(await tickets.save(ticket));
    };

    it('is marked with assigneeAccess instead of productAccess while they are its current assignee, and loses it with the assignment', async () => {
      const grace = agent(GRACE, 'AGENT', [SPECIALISTS]);
      await assignTo(GRACE);
      const view = expectOk(await get.execute({ actor: grace, ticketId }));
      expect(view).toMatchObject({ viewer: 'AGENT', assigneeAccess: true });
      expect(view).not.toHaveProperty('productAccess');
      expect(JSON.stringify(view)).not.toContain(SECRET_EMAIL);
      await assignTo(ADA);
      const after = expectOk(await get.execute({ actor: grace, ticketId }));
      expect(after).toMatchObject({ productAccess: true });
      expect(after).not.toHaveProperty('assigneeAccess');
      expect(expectOk(await get.execute({ actor: agent(ADA, 'AGENT', [TEAM]), ticketId }))).not.toHaveProperty('assigneeAccess'); // the owner team works it anyway
    });

    it('keeps escalationAccess next to assigneeAccess for a specialist who is the current assignee', async () => {
      const reader = new GetTicket(tickets, messages, statuses, new TicketAccessPolicy(), undefined, undefined, undefined, { teamsOf: () => Promise.resolve([SPECIALISTS]), ticketsEscalatedTo: () => Promise.resolve(new Set<string>()) });
      await assignTo(GRACE);
      expect(expectOk(await reader.execute({ actor: agent(GRACE, 'AGENT', [SPECIALISTS]), ticketId }))).toMatchObject({ escalationAccess: true, assigneeAccess: true });
    });

    it.each<[string, ActorRef]>([
      ['an AGENT of the owner team', agent(ADA, 'AGENT', [TEAM])],
      ['a SUPERVISOR outside the owner team: they work every team of the product', agent(GRACE, 'SUPERVISOR', [])],
    ])('is not how %s reads it', async (_, actor) => {
      expect(expectOk(await get.execute({ actor, ticketId }))).not.toHaveProperty('productAccess');
    });

    // ADR-0121 §5: the panel shows the ticket read-only to a VIEWER, as the API marks it; productAccess stays for the clients built before the flag.
    it('marks the view of a VIEWER with readOnlyAccess next to productAccess, even as the current assignee, and no other reader with it', async () => {
      const viewer = agent(GRACE, 'VIEWER', []);
      expect(expectOk(await get.execute({ actor: viewer, ticketId }))).toMatchObject({ viewer: 'AGENT', productAccess: true, readOnlyAccess: true });
      await assignTo(GRACE);
      const assigned = expectOk(await get.execute({ actor: viewer, ticketId }));
      expect(assigned).toMatchObject({ productAccess: true, readOnlyAccess: true });
      expect(assigned).not.toHaveProperty('assigneeAccess');
      for (const actor of [agent(ADA, 'AGENT', [TEAM]), agent(GRACE, 'AGENT', [SPECIALISTS]), agent(GRACE, 'SUPERVISOR', [])]) expect(expectOk(await get.execute({ actor, ticketId }))).not.toHaveProperty('readOnlyAccess');
    });

    it('keeps readOnlyAccess next to escalationAccess for a VIEWER that data put in a team an escalation passed through', async () => {
      const reader = new GetTicket(tickets, messages, statuses, new TicketAccessPolicy(), undefined, undefined, undefined, { teamsOf: () => Promise.resolve([SPECIALISTS]), ticketsEscalatedTo: () => Promise.resolve(new Set<string>()) });
      expect(expectOk(await reader.execute({ actor: agent(GRACE, 'VIEWER', [SPECIALISTS]), ticketId }))).toMatchObject({ escalationAccess: true, readOnlyAccess: true });
      await assignTo(GRACE);
      const assigned = expectOk(await reader.execute({ actor: agent(GRACE, 'VIEWER', [SPECIALISTS]), ticketId }));
      expect(assigned).toMatchObject({ escalationAccess: true, readOnlyAccess: true });
      expect(assigned).not.toHaveProperty('assigneeAccess');
    });

    // ADR-0121 §4: a VIEWER never belongs to a team, but data may still say so (a membership left behind): it never reads as the owner team's AGENT.
    it('reads a VIEWER that data put in the owner team as a product agent, read-only, and never as the AGENT that works it', async () => {
      const viewer = agent(GRACE, 'VIEWER', [TEAM]);
      const view = expectOk(await get.execute({ actor: viewer, ticketId }));
      expect(view).toMatchObject({ viewer: 'AGENT', productAccess: true, readOnlyAccess: true });
      await assignTo(GRACE);
      const assigned = expectOk(await get.execute({ actor: viewer, ticketId }));
      expect(assigned).toMatchObject({ productAccess: true, readOnlyAccess: true });
      expect(assigned).not.toHaveProperty('assigneeAccess');
    });
  });

  it('writes nothing: a read is a read', async () => {
    const before = [tickets.outbox.length, messages.outbox.length, (await tickets.findById(ticketId)).unwrap().toSnapshot().version];
    expectOk(await get.execute({ actor: customer(), ticketId }));
    expectOk(await get.execute({ actor: agent(ADA, 'AGENT', [TEAM]), ticketId }));
    expect([tickets.outbox.length, messages.outbox.length, (await tickets.findById(ticketId)).unwrap().toSnapshot().version]).toEqual(before);
  });

  // ADR-0058 §4: the detail shows the SLA badge of each clock, read at the instant of the request; the customer never sees it.
  describe('the SLA of the ticket (ADR-0058 §4)', () => {
    const readerWith = (terms: FakeSlaTermsDirectory) => new GetTicket(tickets, messages, statuses, new TicketAccessPolicy(), undefined, undefined, undefined, undefined, new TicketSlaReadout(terms, clock));

    it('shows an agent each clock with its state, standing and instants', async () => {
      const terms = new FakeSlaTermsDirectory();
      terms.configure(PRODUCT, slaOn()); // every minute counts: HIGH first response in 240 minutes, from the creation
      await startClocksOf(tickets, ticketId, contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }));
      clock.advance({ minutes: 200 }); // 210 of 240 minutes: less than a quarter left
      const view = expectOk(await readerWith(terms).execute({ actor: agent(ADA, 'AGENT', [TEAM]), ticketId }));
      expect(view.viewer === 'AGENT' && view.sla?.firstResponse).toEqual({ state: 'RUNNING', standing: 'AT_RISK', dueAt: new Date('2026-06-01T16:00:00.000Z'), breachedAt: null, metAt: null });
      expect(view.viewer === 'AGENT' && view.sla?.resolution).toMatchObject({ state: 'RUNNING', standing: 'ON_TIME' });
    });

    it.each(['NONE', 'SUSPENDED'] as const)('shows `firstResponse: null` and the resolution alone when the first-response clock is %s (ADR-0135 §5)', async (state) => {
      const terms = new FakeSlaTermsDirectory();
      terms.configure(PRODUCT, slaOn());
      await startClocksOf(tickets, ticketId, contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }));
      await leaveFirstResponseClock(tickets, ticketId, state);
      const view = expectOk(await readerWith(terms).execute({ actor: agent(ADA, 'AGENT', [TEAM]), ticketId }));
      expect(view.viewer === 'AGENT' && view.sla?.firstResponse).toBeNull();
      expect(view.viewer === 'AGENT' && view.sla?.resolution).toMatchObject({ state: 'RUNNING', standing: 'ON_TIME' });
    });

    it('shows `firstResponse: null` and the resolution alone while the product now says it does not measure it, before the walk suspends the ticket clock (ADR-0135 §5)', async () => {
      const terms = new FakeSlaTermsDirectory();
      terms.configure(PRODUCT, slaOn({ measureFirstResponse: false }));
      await startClocksOf(tickets, ticketId, contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }));
      const view = expectOk(await readerWith(terms).execute({ actor: agent(ADA, 'AGENT', [TEAM]), ticketId }));
      expect(view.viewer === 'AGENT' && view.sla?.firstResponse).toBeNull();
      expect(view.viewer === 'AGENT' && view.sla?.resolution).toMatchObject({ state: 'RUNNING', standing: 'ON_TIME' });
    });

    it('shows none to the customer, for a ticket without clocks, or while the product has its SLA off', async () => {
      const terms = new FakeSlaTermsDirectory();
      terms.configure(PRODUCT, slaOn());
      expect(expectOk(await readerWith(terms).execute({ actor: agent(ADA, 'AGENT', [TEAM]), ticketId }))).not.toHaveProperty('sla');
      await startClocksOf(tickets, ticketId, contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }));
      expect(expectOk(await readerWith(terms).execute({ actor: customer(), ticketId }))).not.toHaveProperty('sla');
      terms.configure(PRODUCT, slaOn({ enabled: false, enabledAt: null }));
      expect(expectOk(await readerWith(terms).execute({ actor: agent(ADA, 'AGENT', [TEAM]), ticketId }))).not.toHaveProperty('sla');
    });

    it('names the policy the clocks kept for an agent, and marks it deleted when the product no longer has it (ADR-0060 §8.6, §8.8)', async () => {
      const terms = new FakeSlaTermsDirectory();
      terms.configure(PRODUCT, slaOn());
      terms.namePolicies(PRODUCT, { [DEFAULT_SLA_POLICY]: 'Estándar' });
      await startClocksOf(tickets, ticketId, contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }));
      const named = expectOk(await readerWith(terms).execute({ actor: agent(ADA, 'AGENT', [TEAM]), ticketId }));
      expect(named.viewer === 'AGENT' && named.sla).toMatchObject({ policyId: DEFAULT_SLA_POLICY, policyName: 'Estándar', policyDeleted: false });
      terms.namePolicies(PRODUCT, {}); // deleted since: the clocks keep its id and their targets
      const deleted = expectOk(await readerWith(terms).execute({ actor: agent(ADA, 'AGENT', [TEAM]), ticketId }));
      expect(deleted.viewer === 'AGENT' && deleted.sla).toMatchObject({ policyId: DEFAULT_SLA_POLICY, policyName: null, policyDeleted: true });
      const ofCustomer = expectOk(await readerWith(terms).execute({ actor: customer(), ticketId }));
      expect(JSON.stringify(ofCustomer)).not.toMatch(/policy/i);
    });
  });
});
