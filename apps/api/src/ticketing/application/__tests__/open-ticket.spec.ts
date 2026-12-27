import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { aCustomField, FakeAliasDirectory, FakeBulletinDirectory, FakeContactDirectory, FakeCustomFieldFormDirectory, FakeProductIntakeDirectory, FakeTopicDirectory, FakeWidgetOriginDirectory, slaKeeper, FakeSlaTermsDirectory, slaOn } from '../../../../test/fakes/fake-ticketing-ports.js';
import { InMemoryMessageRepository } from '../../../../test/in-memory/in-memory-message.repository.js';
import { InMemoryTicketNumberSequence } from '../../../../test/in-memory/in-memory-ticket-number-sequence.js';
import { InMemoryTicketRepository } from '../../../../test/in-memory/in-memory-ticket.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { InsufficientScopeError } from '../../../identity/domain/api-key.errors.js';
import type { ActorRef, Scope } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err } from '../../../shared/kernel/result.js';
import {
  AliasNotAvailableError,
  CustomFieldInvalidError,
  CustomFieldNotAvailableError,
  InvalidMessageDataError,
  InvalidTicketDataError,
  OpenTicketNotAllowedError,
  ProductNotAcceptingTicketsError,
  RequesterConflictError,
  TicketAlreadyExistsError,
  TopicNotAvailableError,
} from '../../domain/ticketing.errors.js';
import { OpenTicket } from '../open-ticket.js';
import type { OpenTicketCommand } from '../open-ticket.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000bb';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const OTHER_TEAM = '00000000-0000-7000-8000-0000000000b2';
const STATUS = '00000000-0000-7000-8000-0000000000c1';
const OTHER_STATUS = '00000000-0000-7000-8000-0000000000c2';
const TOPIC = '00000000-0000-7000-8000-0000000000f1';
const JANE = '00000000-0000-7000-8000-0000000000c9';
const JOHN = '00000000-0000-7000-8000-0000000000ca';
const COMPANY = '00000000-0000-7000-8000-0000000000dd';
const KEY = '00000000-0000-7000-8000-0000000000a9';
const OTHER_KEY = '00000000-0000-7000-8000-0000000000a8';
const SECRET_EMAIL = 'jane.doe@acme.example.com';
const SECRET_NAME = 'Jane Doe';
const SECRET_BODY = 'Please call me on +56 9 1234 5678 about my invoice';
const SECRET_EXTERNAL = 'order-canary-17';

const service = (productId = PRODUCT, scopes: readonly Scope[] = ['tickets:create'], apiKeyId = KEY): ActorRef => ({ type: 'SERVICE', tenantId: TEST_TENANT_ID, productId, apiKeyId, scopes });
const customer = (contactId = JANE, productId = PRODUCT): ActorRef => ({ type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId, productId, companyScope: false });
const GROUP = '00000000-0000-7000-8000-0000000000d1';
const OTHER_GROUP = '00000000-0000-7000-8000-0000000000d2';
const ALIAS = '00000000-0000-7000-8000-0000000000d3';
const SUBTOPIC = '00000000-0000-7000-8000-0000000000f2';
const OUTSIDE_TOPIC = '00000000-0000-7000-8000-0000000000f3';
const groupCustomer = (contactId = JANE, groupId = GROUP): ActorRef => ({ type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId, groupId, companyScope: false });
const agent: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-0000000000e1', tenantAdmin: true, memberships: [{ productId: PRODUCT, role: 'PRODUCT_ADMIN' }], teamIds: [TEAM] };

describe('OpenTicket (docs/04, ADR-0018, ADR-0020, ADR-0025)', () => {
  let tickets: InMemoryTicketRepository;
  let messages: InMemoryMessageRepository;
  let numbers: InMemoryTicketNumberSequence;
  let intake: FakeProductIntakeDirectory;
  let topics: FakeTopicDirectory;
  let contacts: FakeContactDirectory;
  let aliases: FakeAliasDirectory;
  let origins: FakeWidgetOriginDirectory;
  let forms: FakeCustomFieldFormDirectory;
  let bulletins: FakeBulletinDirectory;
  let open: OpenTicket;
  const clock = new FakeClock(new Date('2026-06-01T12:00:00.000Z'));
  const ids = new FakeIdGenerator();

  beforeEach(() => {
    tickets = new InMemoryTicketRepository();
    messages = new InMemoryMessageRepository();
    numbers = new InMemoryTicketNumberSequence();
    intake = new FakeProductIntakeDirectory();
    topics = new FakeTopicDirectory();
    contacts = new FakeContactDirectory(ids);
    aliases = new FakeAliasDirectory();
    origins = new FakeWidgetOriginDirectory();
    forms = new FakeCustomFieldFormDirectory();
    bulletins = new FakeBulletinDirectory();
    intake.offer({ productId: PRODUCT, prefix: 'IBU', ownerTeamId: TEAM, statusId: STATUS, workflowVersion: 3 });
    intake.offer({ productId: OTHER_PRODUCT, prefix: 'OTH', ownerTeamId: OTHER_TEAM, statusId: OTHER_STATUS, workflowVersion: 1 });
    contacts.add({ contactId: JANE, email: SECRET_EMAIL, displayName: SECRET_NAME, companyId: COMPANY });
    contacts.add({ contactId: JOHN, email: 'john@acme.example.com', displayName: 'John Roe' });
    open = new OpenTicket(tickets, messages, numbers, intake, topics, contacts, new InMemoryUnitOfWork(), new DefaultDomainContextFactory(clock, ids), slaKeeper(), aliases, origins, forms, bulletins);
  });

  const command = (override: Partial<OpenTicketCommand> = {}): OpenTicketCommand => ({ actor: service(), body: SECRET_BODY, requester: { email: SECRET_EMAIL }, ...override });
  const ticketOf = async (ticketId: string) => (await tickets.findById(ticketId)).unwrap();

  describe('a product backend with an API key (source API)', () => {
    it('opens a ticket in the default NEW status of the product, on its current workflow version, owned by its help desk', async () => {
      const result = expectOk(await open.execute(command({ correlationId: 'corr-1' })));
      expect(result).toEqual({ ticketId: expect.any(String), number: 'IBU-1', created: true });
      expect((await ticketOf(result.ticketId)).toSnapshot()).toMatchObject({
        number: 'IBU-1',
        productId: PRODUCT,
        ownerTeamId: TEAM,
        assigneeId: null,
        state: { type: 'PRODUCT', statusId: STATUS, workflowVersion: 3 },
        priority: 'NORMAL',
        topicId: null,
        source: 'API',
        externalId: null,
        contactId: JANE,
        contact: { displayName: SECRET_NAME, email: SECRET_EMAIL, companyId: COMPANY },
        createdAt: clock.now(),
        firstResponseAt: null,
        lastMessageAt: clock.now(),
        statusChangedAt: clock.now(),
        messageCount: 1,
      });
      expect(tickets.outbox.map((e) => [e.type, e.actor, e.correlationId])).toEqual([['ticketing.ticket-opened', { type: 'SERVICE', id: KEY }, 'corr-1']]);
    });

    // ADR-0039: the creator may say what the ticket is about; the ticket keeps it and an excerpt of the request, both personal data.
    it('keeps the subject the creator sent (trimmed) and an excerpt of the request', async () => {
      const result = expectOk(await open.execute(command({ subject: '  Factura duplicada ' })));
      expect((await ticketOf(result.ticketId)).toSnapshot()).toMatchObject({ subject: 'Factura duplicada', excerpt: SECRET_BODY });
      const bare = expectOk(await open.execute(command({ body: `${'x'.repeat(100)}\n\n${'y'.repeat(100)}` })));
      expect((await ticketOf(bare.ticketId)).toSnapshot()).toMatchObject({ subject: null, excerpt: `${'x'.repeat(100)} ${'y'.repeat(39)}` });
    });

    it('stores the request as the first message: PUBLIC, written by the contact (not by the key), exactly as sent', async () => {
      const { ticketId } = expectOk(await open.execute(command()));
      const [first] = await messages.findByTicket(ticketId);
      expect(first?.toSnapshot()).toMatchObject({ ticketId, visibility: 'PUBLIC', author: { type: 'CONTACT', id: JANE }, body: SECRET_BODY, createdAt: clock.now() });
      expect(messages.outbox).toEqual([]); // ticket-opened already names it: it is not announced a second time
      expect(tickets.outbox[0]?.payload).toMatchObject({ messageId: first?.id });
    });

    it('finds or creates the contact from the address the caller gave (the API never updates a contact), and the ticket remembers it as it is', async () => {
      const { ticketId } = expectOk(await open.execute(command({ requester: { email: ' NEW.Person@Example.com ', displayName: 'New Person' } })));
      expect(contacts.resolveCalls).toEqual([{ actor: service(), requester: { email: ' NEW.Person@Example.com ', displayName: 'New Person' }, senderAuthenticated: false }]);
      expect((await ticketOf(ticketId)).toSnapshot().contact).toEqual({ displayName: 'New Person', email: 'new.person@example.com', companyId: null });
    });

    it('takes the topic when it is an active topic of the product, and the priority when it is one of the four', async () => {
      topics.allow(PRODUCT, TOPIC);
      const { ticketId } = expectOk(await open.execute(command({ topicId: TOPIC.toUpperCase(), priority: 'HIGH' })));
      expect((await ticketOf(ticketId)).toSnapshot()).toMatchObject({ topicId: TOPIC, priority: 'HIGH' });
    });

    it('numbers each product with its own prefix and counter', async () => {
      const numbersOf = [
        expectOk(await open.execute(command())).number,
        expectOk(await open.execute(command())).number,
        expectOk(await open.execute(command({ actor: service(OTHER_PRODUCT, ['tickets:create'], OTHER_KEY) }))).number,
        expectOk(await open.execute(command())).number,
      ];
      expect(numbersOf).toEqual(['IBU-1', 'IBU-2', 'OTH-1', 'IBU-3']);
    });

    it('needs the scope tickets:create, and the key opens tickets only in its own product', async () => {
      expectErr(await open.execute(command({ actor: service(PRODUCT, ['tickets:read']) })), InsufficientScopeError);
      expectErr(await open.execute(command({ actor: service(PRODUCT, []) })), InsufficientScopeError);
      const { ticketId } = expectOk(await open.execute(command({ actor: service(OTHER_PRODUCT, ['tickets:create'], OTHER_KEY) })));
      expect((await ticketOf(ticketId)).productId).toBe(OTHER_PRODUCT); // the product comes from the key, never from the body
    });

    it('needs to know who it is for: an address, or the request is invalid', async () => {
      expect(expectErr(await open.execute({ actor: service(), body: SECRET_BODY }), InvalidTicketDataError).field).toBe('contact');
      expect(contacts.resolveCalls).toEqual([]);
    });
  });

  describe('a customer of the product (source WEB)', () => {
    it('opens a ticket for the contact the guard already resolved, without resolving anybody', async () => {
      const { ticketId } = expectOk(await open.execute({ actor: customer(), body: SECRET_BODY }));
      expect(contacts.resolveCalls).toEqual([]);
      expect((await ticketOf(ticketId)).toSnapshot()).toMatchObject({ source: 'WEB', contactId: JANE, productId: PRODUCT, contact: { displayName: SECRET_NAME, companyId: COMPANY } });
      const [first] = await messages.findByTicket(ticketId);
      expect(first?.toSnapshot().author).toEqual({ type: 'CONTACT', id: JANE });
    });

    it('opens it in the product of their token, and a requester sent along is ignored (the token says who they are)', async () => {
      const { ticketId } = expectOk(await open.execute({ actor: customer(JOHN, OTHER_PRODUCT), body: 'hola', requester: { email: SECRET_EMAIL } }));
      expect((await ticketOf(ticketId)).toSnapshot()).toMatchObject({ productId: OTHER_PRODUCT, contactId: JOHN, number: 'OTH-1' });
      expect(contacts.resolveCalls).toEqual([]);
    });
  });

  // ADR-0116 §8, §9: a customer of a group's widget opens the ticket through an alias; the product and the level-1 topic come from it, never from the key.
  describe('a customer of a product group (source WEB, through an alias)', () => {
    beforeEach(() => {
      aliases.set(GROUP, ALIAS, { productId: OTHER_PRODUCT, topicId: TOPIC, label: 'Anomalía en el sistema' });
      topics.allow(OTHER_PRODUCT, TOPIC);
      topics.allow(OTHER_PRODUCT, SUBTOPIC);
      topics.allow(OTHER_PRODUCT, OUTSIDE_TOPIC);
      topics.subtrees.set(TOPIC, [TOPIC, SUBTOPIC]);
    });

    it('opens it in the product of the alias, on its level-1 topic, and records the group, the alias and its label', async () => {
      const { ticketId, number } = expectOk(await open.execute({ actor: groupCustomer(), body: SECRET_BODY, aliasId: ALIAS.toUpperCase() }));
      expect(number).toBe('OTH-1');
      expect((await ticketOf(ticketId)).toSnapshot()).toMatchObject({
        productId: OTHER_PRODUCT, ownerTeamId: OTHER_TEAM, topicId: TOPIC, source: 'WEB', contactId: JANE, groupId: GROUP, aliasId: ALIAS, aliasLabel: 'Anomalía en el sistema',
      });
      expect(aliases.asked).toEqual([[GROUP, ALIAS]]);
      expect(contacts.resolveCalls).toEqual([]);
      expect(tickets.outbox[0]?.payload).toMatchObject({ groupId: GROUP, aliasId: ALIAS });
      expect(JSON.stringify(tickets.outbox)).not.toContain('Anomalía'); // events carry ids, never the label
    });

    it('takes a topic of the subtree of the alias\'s level-1 topic', async () => {
      const { ticketId } = expectOk(await open.execute({ actor: groupCustomer(), body: SECRET_BODY, aliasId: ALIAS, topicId: SUBTOPIC }));
      expect((await ticketOf(ticketId)).toSnapshot()).toMatchObject({ productId: OTHER_PRODUCT, topicId: SUBTOPIC });
    });

    it.each([
      ['a topic of the product outside the subtree', OUTSIDE_TOPIC],
      ['an archived topic of the subtree', '00000000-0000-7000-8000-0000000000f4'],
    ])('refuses %s: 422 TOPIC_NOT_AVAILABLE, as at any opening', async (_, topicId) => {
      topics.subtrees.set(TOPIC, [TOPIC, SUBTOPIC, '00000000-0000-7000-8000-0000000000f4']);
      expectErr(await open.execute({ actor: groupCustomer(), body: SECRET_BODY, aliasId: ALIAS, topicId }), TopicNotAvailableError);
      expect(tickets.size).toBe(0);
    });

    it.each<[string, () => void, ActorRef]>([
      ['an alias of another group', () => aliases.set(OTHER_GROUP, '00000000-0000-7000-8000-0000000000d4', { productId: OTHER_PRODUCT, topicId: TOPIC, label: 'Otro' }), groupCustomer()],
      ['an alias the group does not have (removed or unknown)', () => undefined, groupCustomer()],
      ['an alias that is not offered now (its product inactive or its topic archived)', () => aliases.set(GROUP, '00000000-0000-7000-8000-0000000000d4', { productId: OTHER_PRODUCT, topicId: TOPIC, label: 'Pausado', offered: false }), groupCustomer()],
    ])('refuses %s: 422 ALIAS_NOT_AVAILABLE, writing nothing and spending no number', async (_, arrange, actor) => {
      arrange();
      expectErr(await open.execute({ actor, body: SECRET_BODY, aliasId: '00000000-0000-7000-8000-0000000000d4' }), AliasNotAvailableError);
      expect(tickets.size).toBe(0);
      expect(expectOk(await open.execute({ actor: customer(), body: SECRET_BODY })).number).toBe('IBU-1');
    });

    it.each([
      ['no alias', {}],
      ['an alias that is not an id', { aliasId: 'nope' }],
    ])('refuses %s: the alias is what names the product (422 naming aliasId)', async (_, extra) => {
      const error = expectErr(await open.execute({ actor: groupCustomer(), body: SECRET_BODY, ...extra }), InvalidTicketDataError);
      expect(error.field).toBe('aliasId');
      expect(aliases.asked).toEqual([]);
    });

    it('answers the replay of a request through an alias that is not offered any more, writing nothing', async () => {
      const first = expectOk(await open.execute({ actor: groupCustomer(), body: SECRET_BODY, aliasId: ALIAS, externalId: SECRET_EXTERNAL }));
      aliases.set(GROUP, ALIAS, { productId: OTHER_PRODUCT, topicId: TOPIC, label: 'Anomalía en el sistema', offered: false });
      expect(expectOk(await open.execute({ actor: groupCustomer(), body: SECRET_BODY, aliasId: ALIAS, externalId: SECRET_EXTERNAL }))).toEqual({ ticketId: first.ticketId, number: first.number, created: false });
    });

    it.each<[string, ActorRef]>([
      ['a customer of a product', customer()],
      ['a product backend', service()],
    ])('refuses an alias sent by %s: 422 ALIAS_NOT_AVAILABLE (only a group offers aliases)', async (_, actor) => {
      expectErr(await open.execute(command({ actor, aliasId: ALIAS })), AliasNotAvailableError);
      expect(aliases.asked).toEqual([]);
      expect(tickets.size).toBe(0);
    });
  });

  describe('from a bulletin of Shirase (ADR-0173 §4: «Abrir consulta», the ticket is born linked)', () => {
    const INCIDENT = '00000000-0000-7000-8000-00000000ab01'; // letters: its upper case is another spelling of the same id
    const HIDDEN = '00000000-0000-7000-8000-00000000ab02';
    const bulletinOf = async (ticketId: string) => (await ticketOf(ticketId)).toSnapshot().bulletinId;

    it('links the ticket to one the widget of the customer shows, of a product or of a group, and says so after the ticket was opened', async () => {
      bulletins.show(JANE, INCIDENT);
      const { ticketId } = expectOk(await open.execute({ actor: customer(), body: SECRET_BODY, bulletinId: INCIDENT.toUpperCase() }));
      expect(await bulletinOf(ticketId)).toBe(INCIDENT);
      expect(tickets.outbox.map((e) => [e.type, e.actor])).toEqual([
        ['ticketing.ticket-opened', { type: 'CONTACT', id: JANE }],
        ['ticketing.ticket-bulletin-changed', { type: 'CONTACT', id: JANE }],
      ]);
      expect(tickets.outbox[1]?.payload).toEqual({ ticketId, productId: PRODUCT, bulletinId: INCIDENT, previousBulletinId: null });
      aliases.set(GROUP, ALIAS, { productId: OTHER_PRODUCT, topicId: TOPIC, label: 'Anomalía en el sistema' });
      const ofGroup = expectOk(await open.execute({ actor: groupCustomer(), body: SECRET_BODY, aliasId: ALIAS, bulletinId: INCIDENT }));
      expect(await bulletinOf(ofGroup.ticketId)).toBe(INCIDENT);
    });

    it('opens it all the same, linked to none, for one their widget does not show, and for a value that is no id', async () => {
      bulletins.publish(HIDDEN);
      for (const bulletinId of [HIDDEN, 'the outage']) {
        const { ticketId } = expectOk(await open.execute({ actor: customer(), body: SECRET_BODY, bulletinId }));
        expect(await bulletinOf(ticketId)).toBeNull();
      }
      expect(tickets.outbox.map((e) => e.type)).toEqual(['ticketing.ticket-opened', 'ticketing.ticket-opened']);
      expect(bulletins.asked).toEqual([HIDDEN]);
    });

    it("ignores the one a product's backend sends, asking about none: it sees no widget", async () => {
      bulletins.show(JANE, INCIDENT);
      const { ticketId } = expectOk(await open.execute(command({ bulletinId: INCIDENT })));
      expect(await bulletinOf(ticketId)).toBeNull();
      expect(bulletins.asked).toEqual([]);
    });

    it('answers a replay with the ticket as it was, linking nothing', async () => {
      bulletins.show(JANE, INCIDENT);
      const first = expectOk(await open.execute({ actor: customer(), body: SECRET_BODY, externalId: 'again' }));
      expect(expectOk(await open.execute({ actor: customer(), body: SECRET_BODY, externalId: 'again', bulletinId: INCIDENT }))).toEqual({ ...first, created: false });
      expect(await bulletinOf(first.ticketId)).toBeNull();
    });
  });

  // ADR-0118 §8: the API keeps the page only from an origin the widget allows (ADR-0044), without its query or fragment, and never refuses a ticket for its context.
  describe('the system context (ADR-0118 §8)', () => {
    const APP = 'https://app.example.com';
    const sent = { sourcePage: { url: `${APP}/obras/12/planos?token=s3cr3t#tab`, title: 'Planos' }, browser: 'Chrome 131', os: 'Windows', viewport: { width: 1280, height: 720 }, language: 'es-CL', widgetVersion: '0.11.0' };
    const kept = { sourcePage: { url: `${APP}/obras/12/planos`, title: 'Planos' }, browser: 'Chrome 131', os: 'Windows', viewport: { width: 1280, height: 720 }, language: 'es-CL', widgetVersion: '0.11.0' };

    it('keeps the context of a customer of the product, the page without its query string or fragment, when its origin is one the product allows', async () => {
      origins.allow({ productId: PRODUCT }, ['https://other.example.com', APP]);
      const { ticketId } = expectOk(await open.execute({ actor: customer(), body: SECRET_BODY, systemContext: sent }));
      expect((await ticketOf(ticketId)).systemContext).toEqual(kept);
      expect(origins.asked).toEqual([{ productId: PRODUCT }]);
    });

    it('drops only the page when its origin is not one the product allows, and still opens the ticket', async () => {
      origins.allow({ productId: PRODUCT }, ['https://other.example.com']);
      const { ticketId } = expectOk(await open.execute({ actor: customer(), body: SECRET_BODY, systemContext: sent }));
      expect((await ticketOf(ticketId)).systemContext).toEqual({ ...kept, sourcePage: null });
    });

    // The same rule as the CORS of the customer routes (customer-cors.middleware): an empty list allows no origin.
    it('drops the page of a product that allows no origin (an empty list allows none, as the CORS of the customer routes)', async () => {
      origins.allow({ productId: PRODUCT }, []);
      const { ticketId } = expectOk(await open.execute({ actor: customer(), body: SECRET_BODY, systemContext: { sourcePage: sent.sourcePage, browser: 'Chrome 131' } }));
      expect((await ticketOf(ticketId)).systemContext).toEqual({ sourcePage: null, browser: 'Chrome 131', os: null, viewport: null, language: null, widgetVersion: null });
    });

    it('keeps no context at all when the page was all it had and its origin is not allowed', async () => {
      const { ticketId } = expectOk(await open.execute({ actor: customer(), body: SECRET_BODY, systemContext: { sourcePage: sent.sourcePage } }));
      expect((await ticketOf(ticketId)).systemContext).toBeNull();
    });

    it('checks the page of a customer of a group against the origins of the group, not of the product of the alias', async () => {
      aliases.set(GROUP, ALIAS, { productId: OTHER_PRODUCT, topicId: TOPIC, label: 'Anomalía en el sistema' });
      topics.allow(OTHER_PRODUCT, TOPIC);
      origins.allow({ groupId: GROUP }, [APP]);
      origins.allow({ productId: OTHER_PRODUCT }, ['https://other.example.com']);
      const { ticketId } = expectOk(await open.execute({ actor: groupCustomer(), body: SECRET_BODY, aliasId: ALIAS, systemContext: sent }));
      expect((await ticketOf(ticketId)).systemContext).toEqual(kept);
      expect(origins.asked).toEqual([{ groupId: GROUP }]);
    });

    it('checks the page a product backend sends against the origins of its product, as a customer\'s', async () => {
      origins.allow({ productId: PRODUCT }, [APP]);
      const allowed = expectOk(await open.execute(command({ systemContext: sent })));
      expect((await ticketOf(allowed.ticketId)).systemContext).toEqual(kept);
      const elsewhere = expectOk(await open.execute(command({ systemContext: { ...sent, sourcePage: { url: 'https://evil.example.com/a' } } })));
      expect((await ticketOf(elsewhere.ticketId)).systemContext?.sourcePage).toBeNull();
    });

    it.each([
      ['a page on plain http outside loopback', { sourcePage: { url: 'http://app.example.com/a' } }],
      ['a page that is not an address', { sourcePage: { url: 'javascript:alert(1)' } }],
      ['blank texts', { browser: '   ', language: '' }],
      ['a viewport of zero', { viewport: { width: 0, height: 0 } }],
    ])('never refuses a ticket for its context: %s is dropped', async (_, systemContext) => {
      origins.allow({ productId: PRODUCT }, [APP, 'http://app.example.com']);
      const { ticketId } = expectOk(await open.execute({ actor: customer(), body: SECRET_BODY, systemContext }));
      expect((await ticketOf(ticketId)).systemContext).toBeNull();
    });

    it('asks no origins for a context without a page, and keeps none for a ticket opened without a context', async () => {
      const withoutPage = expectOk(await open.execute({ actor: customer(), body: SECRET_BODY, systemContext: { browser: 'Firefox 133' } }));
      expect((await ticketOf(withoutPage.ticketId)).systemContext).toMatchObject({ sourcePage: null, browser: 'Firefox 133' });
      const without = expectOk(await open.execute({ actor: customer(JOHN), body: SECRET_BODY }));
      expect((await ticketOf(without.ticketId)).systemContext).toBeNull();
      expect(origins.asked).toEqual([]);
    });

    // Golden rule 7: the context never leaves through an event (nor, from there, through an integration).
    it('names nothing of the context in the events it records', async () => {
      origins.allow({ productId: PRODUCT }, [APP]);
      expectOk(await open.execute({ actor: customer(), body: SECRET_BODY, systemContext: sent }));
      expect(tickets.outbox.length).toBeGreaterThan(0);
      for (const row of tickets.outbox) expect(row.payload).not.toHaveProperty('systemContext');
      for (const value of ['app.example.com', 'obras', 'Planos', 'Chrome 131', 'es-CL', '0.11.0']) expect(JSON.stringify(tickets.outbox)).not.toContain(value);
    });
  });

  describe('who may open a ticket (golden rule 3: every adapter translates to a command with an identified actor)', () => {
    it.each<[string, ActorRef]>([
      ['an agent', agent],
      ['the system', { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'scheduler' }],
    ])('refuses %s: tickets come from customers and from the backends of a product', async (_, actor) => {
      expectErr(await open.execute(command({ actor })), OpenTicketNotAllowedError);
      expect(tickets.size).toBe(0);
      expect(contacts.resolveCalls).toEqual([]);
    });
  });

  describe('an actor that names a contact that does not exist', () => {
    it('is refused as invalid ticket data, writing nothing and spending no number', async () => {
      const ghost = '00000000-0000-7000-8000-0000000000fe'; // a contact the contacts context has never heard of
      expect(expectErr(await open.execute({ actor: customer(ghost), body: SECRET_BODY }), InvalidTicketDataError).field).toBe('contactId');
      expect(tickets.size).toBe(0);
      expect(await numbers.next('IBU')).toBe(1);
    });
  });

  describe('a product that takes no tickets (ADR-0020: it needs its level-1 team)', () => {
    it('is refused with a domain error, writing nothing, resolving nobody and not spending a number', async () => {
      intake.withdraw(PRODUCT);
      expect(expectErr(await open.execute(command()), ProductNotAcceptingTicketsError).message).toBe('The product does not take tickets');
      expect(tickets.size).toBe(0);
      expect(contacts.resolveCalls).toEqual([]);
      intake.offer({ productId: PRODUCT, prefix: 'IBU', ownerTeamId: TEAM, statusId: STATUS, workflowVersion: 1 });
      expect(expectOk(await open.execute(command())).number).toBe('IBU-1'); // the refused request took no number
    });
  });

  describe('what is refused before anything is written', () => {
    const nothingWasDone = async (): Promise<void> => {
      expect(tickets.size).toBe(0);
      expect(contacts.resolveCalls).toEqual([]); // no contact is created for a request that was never going to open a ticket
      expect(await numbers.next('IBU')).toBe(1); // and no number is spent
    };

    it.each([
      ['an empty body', { body: '' }],
      ['a body of blanks', { body: '  \n ' }],
      ['a body over the maximum', { body: 'x'.repeat(20_001) }],
    ])('refuses %s', async (_, override) => {
      expectErr(await open.execute(command(override)), InvalidMessageDataError);
      await nothingWasDone();
    });

    it.each([
      ['a priority outside the four', { priority: 'CRITICAL' }, 'priority'],
      ['a topic that is not an id', { topicId: 'billing' }, 'topicId'],
      ['an external id that is blank', { externalId: '   ' }, 'externalId'],
      ['an external id over 200 characters', { externalId: 'x'.repeat(201) }, 'externalId'],
      ['a blank subject', { subject: '  ' }, 'subject'],
      ['a subject over 200 characters', { subject: 'x'.repeat(201) }, 'subject'],
      ['a subject with a line break', { subject: 'a\nb' }, 'subject'],
    ])('refuses %s', async (_, override, field) => {
      expect(expectErr(await open.execute(command(override)), InvalidTicketDataError).field).toBe(field);
      await nothingWasDone();
    });

    it('refuses a topic that is not an active topic of THE product (archived, unknown, or another product\'s)', async () => {
      topics.allow(OTHER_PRODUCT, TOPIC); // an active topic, of another product
      expectErr(await open.execute(command({ topicId: TOPIC })), TopicNotAvailableError);
      expectErr(await open.execute(command({ topicId: '00000000-0000-7000-8000-0000000000f2' })), TopicNotAvailableError);
      await nothingWasDone();
    });

    it('hands the invalid address of the requester back as invalid ticket data, writing nothing', async () => {
      contacts.failWith(new InvalidTicketDataError('contact'));
      expect(expectErr(await open.execute(command()), InvalidTicketDataError).field).toBe('contact');
      contacts.failWith(undefined);
      expect(tickets.size).toBe(0);
      expect(await numbers.next('IBU')).toBe(1);
    });

    it.each([
      ['a requester that could not be settled', new RequesterConflictError()],
      ['a concurrent modification of the contact', new ConcurrencyError('Contact', JANE)],
    ])('hands %s back for the 409 problem, writing nothing and spending no number', async (_, error) => {
      contacts.failWith(error);
      const result = await open.execute(command());
      expect(result.isErr() && result.unwrapErr()).toBe(error);
      contacts.failWith(undefined);
      expect(tickets.size).toBe(0);
      expect(await numbers.next('IBU')).toBe(1);
    });
  });

  // ADR-0018: the number is reserved BEFORE the transaction and not rolled back: a ticket that is not saved leaves a gap, which is expected.
  it('leaves a gap in the numbers when the ticket could not be saved, and does not compensate for it', async () => {
    const real = tickets.save.bind(tickets);
    vi.spyOn(tickets, 'save').mockImplementationOnce(() => Promise.resolve(Err(new ConcurrencyError('Ticket', 'x'))));
    expectErr(await open.execute(command()), ConcurrencyError);
    expect(tickets.size).toBe(0);
    vi.spyOn(tickets, 'save').mockImplementation(real);
    expect(expectOk(await open.execute(command())).number).toBe('IBU-2'); // IBU-1 was spent by the request that failed
  });

  it('hands back the error of the message when it could not be saved, so the transaction rolls back with the ticket', async () => {
    vi.spyOn(messages, 'save').mockResolvedValueOnce(Err(new ConcurrencyError('Message', 'x')));
    expectErr(await open.execute(command()), ConcurrencyError);
  });

  describe('idempotent by {product, source, externalId} (docs/04: a retry is not a second ticket)', () => {
    it('answers the same ticket to the same request again, writing nothing, resolving nobody and spending no number', async () => {
      const first = expectOk(await open.execute(command({ externalId: SECRET_EXTERNAL })));
      const callsBefore = contacts.resolveCalls.length;
      const events = tickets.outbox.length;
      const again = expectOk(await open.execute(command({ externalId: SECRET_EXTERNAL })));
      expect(again).toEqual({ ticketId: first.ticketId, number: 'IBU-1', created: false });
      expect(contacts.resolveCalls).toHaveLength(callsBefore);
      expect(tickets.outbox).toHaveLength(events);
      expect(await messages.findByTicket(first.ticketId)).toHaveLength(1);
      expect(expectOk(await open.execute(command())).number).toBe('IBU-2'); // the replay took no number
    });

    it('finds the same request whatever blanks surround the id', async () => {
      const first = expectOk(await open.execute(command({ externalId: SECRET_EXTERNAL })));
      expect(expectOk(await open.execute(command({ externalId: `  ${SECRET_EXTERNAL}  ` }))).ticketId).toBe(first.ticketId);
    });

    it('answers the replay even when the request would be refused now (the topic was archived since)', async () => {
      topics.allow(PRODUCT, TOPIC);
      const first = expectOk(await open.execute(command({ externalId: 'ext-topic', topicId: TOPIC })));
      const archivedLater = new FakeTopicDirectory(); // knows no active topic
      const reopen = new OpenTicket(tickets, messages, numbers, intake, archivedLater, contacts, new InMemoryUnitOfWork(), new DefaultDomainContextFactory(clock, ids), slaKeeper(), aliases, origins, forms, bulletins);
      expect(expectOk(await reopen.execute(command({ externalId: 'ext-topic', topicId: TOPIC }))).ticketId).toBe(first.ticketId);
    });

    // ADR-0034 §1: a replay answers the ticket the first request opened and writes nothing, so it does not depend on whether the
    // product still takes tickets: the ticket exists, and the sender is only asking again.
    it('answers the replay even when the product has stopped taking tickets since, writing nothing and spending no number', async () => {
      const first = expectOk(await open.execute(command({ externalId: SECRET_EXTERNAL })));
      const [calls, events] = [contacts.resolveCalls.length, tickets.outbox.length];
      intake.withdraw(PRODUCT);
      expect(expectOk(await open.execute(command({ externalId: SECRET_EXTERNAL })))).toEqual({ ticketId: first.ticketId, number: 'IBU-1', created: false });
      expect([contacts.resolveCalls.length, tickets.outbox.length, tickets.size]).toEqual([calls, events, 1]);
      expectErr(await open.execute(command({ externalId: 'another-request' })), ProductNotAcceptingTicketsError); // only a request that would open a ticket is refused
      intake.offer({ productId: PRODUCT, prefix: 'IBU', ownerTeamId: TEAM, statusId: STATUS, workflowVersion: 3 });
      expect(expectOk(await open.execute(command())).number).toBe('IBU-2');
    });

    it('scopes the key to the product: the same id from another product\'s backend is another ticket, never the first one', async () => {
      const first = expectOk(await open.execute(command({ externalId: 'shared-17' })));
      const other = expectOk(await open.execute(command({ actor: service(OTHER_PRODUCT, ['tickets:create'], OTHER_KEY), externalId: 'shared-17' })));
      expect(other.ticketId).not.toBe(first.ticketId);
      expect(other.created).toBe(true);
    });

    it('scopes the key to the source: the same id through the widget is another ticket', async () => {
      const api = expectOk(await open.execute(command({ externalId: 'ext-1' })));
      const web = expectOk(await open.execute({ actor: customer(), body: 'hola', externalId: 'ext-1' }));
      expect(web.ticketId).not.toBe(api.ticketId);
    });

    it('does not hand a customer the ticket of ANOTHER customer who used the same id: that is a conflict, not a replay', async () => {
      const first = expectOk(await open.execute({ actor: customer(JANE), body: 'hola', externalId: 'ext-1' }));
      expect(expectOk(await open.execute({ actor: customer(JANE), body: 'hola', externalId: 'ext-1' })).ticketId).toBe(first.ticketId); // the same customer retrying
      expect(expectErr(await open.execute({ actor: customer(JOHN), body: 'hola', externalId: 'ext-1' }), TicketAlreadyExistsError).reason).toBe('EXTERNAL_ID');
    });

    // Two requests that both found the key free and both open a ticket: the unique index lets one win, the other rolled back
    // and finds the winner in a fresh read instead of failing a request that is, after all, a retry.
    it('answers the winner to the request that lost the race for the key', async () => {
      const real = tickets.save.bind(tickets);
      let winner = '';
      vi.spyOn(tickets, 'save').mockImplementationOnce(async (ticket) => {
        const other = expectOk(await open.execute(command({ externalId: 'ext-race' })));
        winner = other.ticketId;
        return real(ticket); // the key is taken now: the in-memory index says so
      });
      const result = expectOk(await open.execute(command({ externalId: 'ext-race' })));
      expect(result).toEqual({ ticketId: winner, number: expect.any(String), created: false });
      expect(tickets.size).toBe(1);
    });

    it('hands the conflict back when the key is taken by a ticket that cannot be found (it cannot be a retry)', async () => {
      vi.spyOn(tickets, 'save').mockResolvedValue(Err(new TicketAlreadyExistsError('EXTERNAL_ID')));
      expectErr(await open.execute(command({ externalId: 'ext-ghost' })), TicketAlreadyExistsError);
    });
  });

  // Golden rule 7: events and errors carry ids and facts; the requester, the body and the sender's id are personal data.
  it('never puts the address, the name, the body or the external id in an event or in an error', async () => {
    const ok = expectOk(await open.execute(command({ externalId: SECRET_EXTERNAL })));
    expect(ok).toEqual({ ticketId: expect.any(String), number: 'IBU-1', created: true });
    const failures = [
      expectErr(await open.execute(command({ body: '', externalId: SECRET_EXTERNAL })), InvalidMessageDataError),
      expectErr(await open.execute(command({ topicId: TOPIC, externalId: 'x' })), TopicNotAvailableError),
    ];
    const text = JSON.stringify([tickets.outbox, messages.outbox, failures.map((f) => [f.message, f.code])]);
    for (const secret of [SECRET_EMAIL, SECRET_NAME, 'Jane', SECRET_BODY, 'call me', SECRET_EXTERNAL, 'canary']) expect(text).not.toContain(secret);
  });

  describe('SLA clocks (ADR-0058 §8: a ticket gets them when it enters a product whose SLA is on)', () => {
    const openWith = (terms: FakeSlaTermsDirectory) => new OpenTicket(tickets, messages, numbers, intake, topics, contacts, new InMemoryUnitOfWork(), new DefaultDomainContextFactory(clock, ids), slaKeeper(terms), aliases, origins, forms, bulletins);

    it('starts both clocks from the creation, with the targets of the priority of the ticket', async () => {
      const terms = new FakeSlaTermsDirectory();
      terms.configure(PRODUCT, slaOn());
      const { ticketId } = expectOk(await openWith(terms).execute(command({ priority: 'URGENT' })));
      expect((await ticketOf(ticketId)).slaClocks).toMatchObject({
        pausedForCustomerReply: false,
        firstResponse: { state: 'RUNNING', targetMinutes: 60, since: clock.now(), dueAt: new Date(clock.now().getTime() + 60 * 60_000) },
        resolution: { state: 'RUNNING', targetMinutes: 480, since: clock.now(), dueAt: new Date(clock.now().getTime() + 480 * 60_000) },
      });
    });

    it('starts none in a product whose SLA is off', async () => {
      const terms = new FakeSlaTermsDirectory();
      terms.configure(PRODUCT, slaOn({ enabled: false }));
      const { ticketId } = expectOk(await openWith(terms).execute(command()));
      expect((await ticketOf(ticketId)).slaClocks).toBeNull();
    });
  });

  describe('custom field values (ADR-0118 §3, §6)', () => {
    const PROJECT = '00000000-0000-7000-8000-00000000f101';
    const PLATFORM = '00000000-0000-7000-8000-00000000f102';
    const VERSION = '00000000-0000-7000-8000-00000000f103';
    const SECRET_VALUE = 'Canary project the customer typed';

    beforeEach(() => {
      topics.allow(PRODUCT, TOPIC);
      forms.define(
        PRODUCT,
        [
          aCustomField({ id: PROJECT, key: 'project' }),
          aCustomField({ id: PLATFORM, key: 'platform', type: 'SELECT', options: [{ value: 'web', label: 'Web' }, { value: 'app', label: 'App móvil' }] }),
          // §5: hidden by default, REQUIRED when the platform is the app.
          aCustomField({ id: VERSION, key: 'version', defaultRule: 'HIDDEN', condition: { fieldId: PLATFORM, values: ['app'], raiseTo: 'REQUIRED' } }),
        ],
        [{ id: TOPIC, parentTopicId: null, fieldRules: [{ fieldId: PROJECT, rule: 'REQUIRED' }] }],
      );
    });

    it('opens with the values of the form, trimmed, a SELECT with the label of its option, and names none in an event', async () => {
      const { ticketId } = expectOk(await open.execute({ actor: customer(), body: SECRET_BODY, topicId: TOPIC, customFields: { project: ` ${SECRET_VALUE} `, platform: 'app', version: '4.2.1' } }));
      expect((await ticketOf(ticketId)).customFields).toEqual([
        { fieldId: PROJECT, key: 'project', type: 'TEXT', fill: 'MANUAL', value: SECRET_VALUE },
        { fieldId: PLATFORM, key: 'platform', type: 'SELECT', fill: 'MANUAL', value: 'app', label: 'App móvil' },
        { fieldId: VERSION, key: 'version', type: 'TEXT', fill: 'MANUAL', value: '4.2.1' },
      ]);
      expect(JSON.stringify(tickets.outbox)).not.toContain(SECRET_VALUE);
      expect(forms.asked.at(-1)).toEqual({ productId: PRODUCT, topicId: TOPIC, values: { project: ` ${SECRET_VALUE} `, platform: 'app', version: '4.2.1' }, hostOptions: {}, context: { page: {}, token: {} } });
    });

    it('asks for the REQUIRED fields of the topic, conditions included, even when the request names none, and writes nothing', async () => {
      const missing = expectErr(await open.execute({ actor: customer(), body: SECRET_BODY, topicId: TOPIC }), CustomFieldInvalidError);
      expect(missing.customFieldErrors).toEqual([{ key: 'project', reason: 'REQUIRED' }]);
      const raised = expectErr(await open.execute({ actor: customer(), body: SECRET_BODY, topicId: TOPIC, customFields: { project: 'x', platform: 'app' } }), CustomFieldInvalidError);
      expect(raised.customFieldErrors).toEqual([{ key: 'version', reason: 'REQUIRED' }]);
      expect(tickets.outbox).toEqual([]);
      expect(await numbers.next('IBU')).toBe(1); // no number was spent
    });

    it('refuses an unknown key, a hidden field and a bad value, per key, never echoing the value', async () => {
      const refused = expectErr(await open.execute({ actor: service(), body: SECRET_BODY, requester: { email: SECRET_EMAIL }, customFields: { ghost: SECRET_VALUE, version: '1', platform: 'tablet' } }), CustomFieldNotAvailableError);
      expect(refused.customFieldErrors).toEqual([
        { key: 'platform', reason: 'NOT_AN_OPTION' },
        { key: 'version', reason: 'NOT_AVAILABLE' },
        { key: 'ghost', reason: 'NOT_AVAILABLE' },
      ]);
      expect(JSON.stringify(refused.problemMembers)).not.toContain(SECRET_VALUE);
      expect(contacts.resolveCalls).toEqual([]); // refused before the contact is resolved
    });

    it('opens a ticket without a topic on the defaults, and a product without fields as before', async () => {
      expectOk(await open.execute({ actor: customer(), body: SECRET_BODY }));
      const { ticketId } = expectOk(await open.execute({ actor: customer(JANE, OTHER_PRODUCT), body: SECRET_BODY }));
      expect((await ticketOf(ticketId)).customFields).toEqual([]);
    });
  });

  describe('HOST values (ADR-0118 §7: the options are the token of the request, or the product backend\'s own)', () => {
    const WORK = '00000000-0000-7000-8000-00000000f201';
    const options = [{ value: 'prj_123', label: 'Obra Las Condes' }, { value: 'prj_456', label: 'Edificio Ñuñoa' }];
    const tokenData = (fieldOptions: Record<string, typeof options> = { workSite: options }) => ({ fieldOptions, context: {} });

    beforeEach(() => {
      forms.define(PRODUCT, [aCustomField({ id: WORK, key: 'workSite', type: 'SELECT', source: 'HOST', defaultRule: 'REQUIRED' })]);
    });

    it('keeps a customer\'s value that is one of the token\'s options, with the token\'s label', async () => {
      const { ticketId } = expectOk(await open.execute({ actor: customer(), body: SECRET_BODY, customFields: { workSite: 'prj_456' }, tokenData: tokenData() }));
      expect((await ticketOf(ticketId)).customFields).toEqual([{ fieldId: WORK, key: 'workSite', type: 'SELECT', fill: 'MANUAL', value: 'prj_456', label: 'Edificio Ñuñoa' }]);
      expect(forms.asked.at(-1)?.hostOptions).toEqual({ workSite: options });
    });

    it('refuses a customer\'s value the token does not bring, and one that names its own label', async () => {
      for (const workSite of ['prj_999', { value: 'prj_123', label: 'Obra falsa' }]) {
        const refused = expectErr(await open.execute({ actor: customer(), body: SECRET_BODY, customFields: { workSite }, tokenData: tokenData() }), CustomFieldInvalidError);
        expect(refused.customFieldErrors).toEqual([{ key: 'workSite', reason: workSite === 'prj_999' ? 'NOT_AN_OPTION' : 'TYPE' }]);
      }
    });

    it('neither asks a customer for a HOST field the token brings no options for, REQUIRED as it is, nor takes a value for it', async () => {
      expectOk(await open.execute({ actor: customer(), body: SECRET_BODY, tokenData: tokenData({}) }));
      expectOk(await open.execute({ actor: customer(), body: SECRET_BODY }));
      const refused = expectErr(await open.execute({ actor: customer(), body: SECRET_BODY, customFields: { workSite: 'prj_123' }, tokenData: tokenData({ other: options }) }), CustomFieldNotAvailableError);
      expect(refused.customFieldErrors).toEqual([{ key: 'workSite', reason: 'NOT_AVAILABLE' }]);
    });

    it('takes any { value, label } from a product backend, within the limits, and asks it for a REQUIRED HOST field', async () => {
      const { ticketId } = expectOk(await open.execute(command({ customFields: { workSite: { value: 'prj_9', label: ' Obra Nueva ' } }, tokenData: tokenData() })));
      expect((await ticketOf(ticketId)).customFields).toEqual([{ fieldId: WORK, key: 'workSite', type: 'SELECT', fill: 'MANUAL', value: 'prj_9', label: 'Obra Nueva' }]);
      expect(forms.asked.at(-1)?.hostOptions).toBe('LABELLED'); // a service has no customer token: whatever it claims to carry is not read
      const cases: [unknown, string][] = [['prj_9', 'TYPE'], [{ value: 'v'.repeat(101), label: 'Obra' }, 'TOO_LONG'], [{ value: 'prj_9', label: 'l'.repeat(121) }, 'TOO_LONG']];
      for (const [workSite, reason] of cases) {
        expect(expectErr(await open.execute(command({ customFields: { workSite } })), CustomFieldInvalidError).customFieldErrors).toEqual([{ key: 'workSite', reason }]);
      }
      expect(expectErr(await open.execute(command()), CustomFieldInvalidError).customFieldErrors).toEqual([{ key: 'workSite', reason: 'REQUIRED' }]);
    });
  });

  describe('MULTI_SELECT values (ADR-0118 §2, Q8: a list of options, with a label per option)', () => {
    const MODULES = '00000000-0000-7000-8000-00000000f401';
    const SHEET = '00000000-0000-7000-8000-00000000f402';
    const SITES = '00000000-0000-7000-8000-00000000f403';
    const sites = [{ value: 'prj_123', label: 'Obra Las Condes' }, { value: 'prj_456', label: 'Edificio Ñuñoa' }];
    const modules = [{ value: 'planos', label: 'Planos' }, { value: 'costos', label: 'Costos' }, { value: 'ventas', label: 'Ventas' }];

    beforeEach(() => {
      forms.define(PRODUCT, [
        aCustomField({ id: MODULES, key: 'modules', type: 'MULTI_SELECT', options: modules }),
        // §5, Q8: REQUIRED when the modules contain «Planos».
        aCustomField({ id: SHEET, key: 'sheet', defaultRule: 'HIDDEN', condition: { fieldId: MODULES, values: ['planos'], raiseTo: 'REQUIRED' } }),
        aCustomField({ id: SITES, key: 'sites', type: 'MULTI_SELECT', source: 'HOST' }),
      ]);
    });

    it('keeps the options chosen in the order given, with their labels, and a HOST one with the token\'s labels', async () => {
      const { ticketId } = expectOk(
        await open.execute({ actor: customer(), body: SECRET_BODY, customFields: { modules: ['costos', 'planos'], sheet: 'A-101', sites: ['prj_456'] }, tokenData: { fieldOptions: { sites }, context: {} } }),
      );
      expect((await ticketOf(ticketId)).customFields).toEqual([
        { fieldId: MODULES, key: 'modules', type: 'MULTI_SELECT', fill: 'MANUAL', value: ['costos', 'planos'], label: ['Costos', 'Planos'] },
        { fieldId: SHEET, key: 'sheet', type: 'TEXT', fill: 'MANUAL', value: 'A-101' },
        { fieldId: SITES, key: 'sites', type: 'MULTI_SELECT', fill: 'MANUAL', value: ['prj_456'], label: ['Edificio Ñuñoa'] },
      ]);
    });

    it('asks for the field a contained option makes REQUIRED, and nothing when the list does not contain it', async () => {
      const raised = expectErr(await open.execute({ actor: customer(), body: SECRET_BODY, customFields: { modules: ['ventas', 'planos'] } }), CustomFieldInvalidError);
      expect(raised.customFieldErrors).toEqual([{ key: 'sheet', reason: 'REQUIRED' }]);
      expectOk(await open.execute({ actor: customer(), body: SECRET_BODY, customFields: { modules: ['ventas'] } }));
    });

    it('refuses an empty list, a repeated option, an option it does not offer and a single value, per key', async () => {
      const cases: [unknown, string][] = [[[], 'EMPTY'], [['ventas', 'ventas'], 'TYPE'], [['ventas', 'otros'], 'NOT_AN_OPTION'], ['ventas', 'TYPE']];
      for (const [value, reason] of cases) {
        expect(expectErr(await open.execute({ actor: customer(), body: SECRET_BODY, customFields: { modules: value } }), CustomFieldInvalidError).customFieldErrors).toEqual([{ key: 'modules', reason }]);
      }
    });

    it('takes a list of { value, label } from a product backend for a HOST MULTI_SELECT', async () => {
      const { ticketId } = expectOk(await open.execute(command({ customFields: { sites: [{ value: 'prj_9', label: ' Obra Nueva ' }, { value: 'prj_123', label: 'Obra Las Condes' }] } })));
      expect((await ticketOf(ticketId)).customFields).toEqual([{ fieldId: SITES, key: 'sites', type: 'MULTI_SELECT', fill: 'MANUAL', value: ['prj_9', 'prj_123'], label: ['Obra Nueva', 'Obra Las Condes'] }]);
      expect(expectErr(await open.execute(command({ customFields: { sites: ['prj_9'] } })), CustomFieldInvalidError).customFieldErrors).toEqual([{ key: 'sites', reason: 'TYPE' }]);
    });
  });

  describe('CONTEXT values (ADR-0118 §8: only what is declared, through the channel of its trust)', () => {
    const BUILD = '00000000-0000-7000-8000-00000000f301';
    const PLAN = '00000000-0000-7000-8000-00000000f302';
    const SEATS = '00000000-0000-7000-8000-00000000f303';
    const ENV = '00000000-0000-7000-8000-00000000f304';
    const GONE = '00000000-0000-7000-8000-00000000f305';
    const NOTE = '00000000-0000-7000-8000-00000000f306';
    const SECRET_CONTEXT = 'Canary context the page sent';
    const context = (key: string, override: Omit<Parameters<typeof aCustomField>[0], 'key'>) => aCustomField({ fill: 'CONTEXT', trust: 'PAGE', visibleToCustomer: false, ...override, key });

    beforeEach(() => {
      forms.define(PRODUCT, [
        context('appBuild', { id: BUILD }),
        context('plan', { id: PLAN, trust: 'TOKEN', type: 'SELECT', options: [{ value: 'pro', label: 'Pro' }, { value: 'free', label: 'Gratis' }] }),
        context('seats', { id: SEATS, type: 'NUMBER', trust: 'TOKEN' }),
        context('environment', { id: ENV }),
        context('legacy', { id: GONE, archived: true }),
        aCustomField({ id: NOTE, key: 'note' }),
      ]);
    });

    it("keeps a customer's PAGE values from the request and TOKEN values from the token only, with their trust, and drops the rest without refusing", async () => {
      const { ticketId } = expectOk(
        await open.execute({
          actor: customer(),
          body: SECRET_BODY,
          customFields: { note: 'hola' },
          context: { appBuild: ` ${SECRET_CONTEXT} `, plan: 'pro', environment: 42, legacy: 'x', ghost: 'y', note: 'z' },
          tokenData: { fieldOptions: {}, context: { plan: 'free', seats: 12, appBuild: 'from-the-token', ghost: 'w' } },
        }),
      );
      expect((await ticketOf(ticketId)).customFields).toEqual([
        { fieldId: NOTE, key: 'note', type: 'TEXT', fill: 'MANUAL', value: 'hola' },
        { fieldId: BUILD, key: 'appBuild', type: 'TEXT', fill: 'CONTEXT', trust: 'PAGE', value: SECRET_CONTEXT },
        { fieldId: PLAN, key: 'plan', type: 'SELECT', fill: 'CONTEXT', trust: 'TOKEN', value: 'free', label: 'Gratis' },
        { fieldId: SEATS, key: 'seats', type: 'NUMBER', fill: 'CONTEXT', trust: 'TOKEN', value: 12 },
      ]);
      expect(JSON.stringify(tickets.outbox)).not.toContain(SECRET_CONTEXT);
    });

    it('drops a value of the wrong type, a TEXT over 200 characters, an option the catalog does not declare, and keys past the twentieth', async () => {
      const crowd = Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`k${String(i)}`, 'x']));
      const { ticketId } = expectOk(
        await open.execute({
          actor: customer(),
          body: SECRET_BODY,
          context: { ...crowd, appBuild: '4.2.1' },
          tokenData: { fieldOptions: {}, context: { plan: 'enterprise', seats: '12' } },
        }),
      );
      expect((await ticketOf(ticketId)).customFields).toEqual([]);
      for (const appBuild of ['x'.repeat(201), 'two\nlines', '   ', true]) {
        const { ticketId: next } = expectOk(await open.execute({ actor: customer(), body: SECRET_BODY, context: { appBuild } }));
        expect((await ticketOf(next)).customFields).toEqual([]);
      }
      const { ticketId: fits } = expectOk(await open.execute({ actor: customer(), body: SECRET_BODY, context: { appBuild: 'x'.repeat(200) } }));
      expect((await ticketOf(fits)).customFields).toHaveLength(1);
    });

    it('takes both trusts from a product backend\'s context, the product itself (§8), and nothing from a token it did not present', async () => {
      const { ticketId } = expectOk(await open.execute(command({ context: { appBuild: '4.2.1', plan: 'pro' }, tokenData: { fieldOptions: {}, context: { seats: 3 } } })));
      expect((await ticketOf(ticketId)).customFields).toEqual([
        { fieldId: BUILD, key: 'appBuild', type: 'TEXT', fill: 'CONTEXT', trust: 'PAGE', value: '4.2.1' },
        { fieldId: PLAN, key: 'plan', type: 'SELECT', fill: 'CONTEXT', trust: 'TOKEN', value: 'pro', label: 'Pro' },
      ]);
    });

    it('refuses a CONTEXT key sent as a form value: the form never shows one', async () => {
      const refused = expectErr(await open.execute({ actor: customer(), body: SECRET_BODY, customFields: { appBuild: '4.2.1' } }), CustomFieldNotAvailableError);
      expect(refused.customFieldErrors).toEqual([{ key: 'appBuild', reason: 'NOT_AVAILABLE' }]);
    });
  });
});
