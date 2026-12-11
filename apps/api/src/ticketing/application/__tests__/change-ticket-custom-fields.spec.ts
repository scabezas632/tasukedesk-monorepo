import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { aCustomField, FakeCustomFieldFormDirectory, FakeStatusDirectory } from '../../../../test/fakes/fake-ticketing-ports.js';
import { InMemoryTicketRepository } from '../../../../test/in-memory/in-memory-ticket.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef, ProductRole } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { StatusCategory } from '../../../shared/kernel/status-category.js';
import { Ticket } from '../../domain/ticket.js';
import type { TicketSnapshot } from '../../domain/ticket.js';
import { TicketNumber } from '../../domain/ticket-number.js';
import { CustomFieldInvalidError, CustomFieldNotAvailableError, CustomFieldsChangeNotAllowedError, CustomFieldsNotEditableError, TicketNotFoundError, TicketNotModifiableError } from '../../domain/ticketing.errors.js';
import { ChangeMyTicketCustomFields, ChangeTicketCustomFields } from '../change-ticket-custom-fields.js';
import { TicketAccessPolicy } from '../ticket-access.policy.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000bb';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const OTHER_TEAM = '00000000-0000-7000-8000-0000000000b2';
const STATUS = '00000000-0000-7000-8000-0000000000c1';
const SOLVED = '00000000-0000-7000-8000-0000000000c2';
const CLOSED = '00000000-0000-7000-8000-0000000000c3';
const JANE = '00000000-0000-7000-8000-0000000000c9';
const JOHN = '00000000-0000-7000-8000-0000000000ca';
const ADA = '00000000-0000-7000-8000-0000000000e1';
const TOPIC = '00000000-0000-7000-8000-0000000000d1';
const OTHER_TOPIC = '00000000-0000-7000-8000-0000000000d2';
const PROJECT = '00000000-0000-7000-8000-00000000f101';
const PLATFORM = '00000000-0000-7000-8000-00000000f102';
const VERSION = '00000000-0000-7000-8000-00000000f103';
const INTERNAL = '00000000-0000-7000-8000-00000000f104';
const SECRET = 'Canary project the customer typed';

const agent = (role: ProductRole | null, teamIds: readonly string[] = [OTHER_TEAM], productId = PRODUCT): ActorRef => ({
  type: 'AGENT',
  tenantId: TEST_TENANT_ID,
  agentId: ADA,
  tenantAdmin: false,
  memberships: role === null ? [] : [{ productId, role }],
  teamIds,
});
const customer = (contactId = JANE): ActorRef => ({ type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId, productId: PRODUCT, companyScope: false });

describe('ChangeTicketCustomFields and ChangeMyTicketCustomFields (ADR-0118 §3, §6, §10)', () => {
  let tickets: InMemoryTicketRepository;
  let statuses: FakeStatusDirectory;
  let forms: FakeCustomFieldFormDirectory;
  let byAgent: ChangeTicketCustomFields;
  let byCustomer: ChangeMyTicketCustomFields;
  let ticketId: string;
  const ids = new FakeIdGenerator();
  let sequence = 100;

  const store = async (override: Partial<TicketSnapshot> = {}): Promise<string> => {
    const contexts = new DefaultDomainContextFactory(new FakeClock(), ids);
    const opened = expectOk(
      Ticket.open(
        {
          number: expectOk(TicketNumber.of('IBU', (sequence += 1))),
          productId: PRODUCT,
          ownerTeamId: TEAM,
          statusId: STATUS,
          workflowVersion: 1,
          source: 'WEB',
          topicId: TOPIC,
          contactId: JANE,
          contact: { displayName: 'Jane Doe', email: 'jane@acme.example.com', companyId: null },
          firstMessageId: ids.next(),
          firstMessageBody: 'My login fails',
          customFields: [{ fieldId: PROJECT, key: 'project', fill: 'MANUAL', value: 'Las Condes' }],
        },
        contexts.create({ actor: customer() }),
      ),
    );
    expectOk(await tickets.save(Ticket.fromSnapshot({ ...opened.toSnapshot(), ...override, version: 0 })));
    tickets.outbox.length = 0;
    return opened.id;
  };
  const stored = async () => (await tickets.findById(ticketId)).unwrap();

  beforeEach(async () => {
    tickets = new InMemoryTicketRepository();
    statuses = new FakeStatusDirectory();
    statuses.set(PRODUCT, STATUS, StatusCategory.OPEN);
    statuses.set(PRODUCT, SOLVED, StatusCategory.SOLVED);
    statuses.set(PRODUCT, CLOSED, StatusCategory.CLOSED);
    forms = new FakeCustomFieldFormDirectory();
    forms.define(
      PRODUCT,
      [
        aCustomField({ id: PROJECT, key: 'project' }),
        aCustomField({ id: PLATFORM, key: 'platform', type: 'SELECT', options: [{ value: 'web', label: 'Web' }, { value: 'app', label: 'App móvil' }] }),
        aCustomField({ id: VERSION, key: 'version', defaultRule: 'HIDDEN', condition: { fieldId: PLATFORM, values: ['app'], raiseTo: 'REQUIRED' } }),
        aCustomField({ id: INTERNAL, key: 'internal', visibleToCustomer: false }),
      ],
      [
        { id: TOPIC, parentTopicId: null, fieldRules: [{ fieldId: PROJECT, rule: 'REQUIRED' }] },
        { id: OTHER_TOPIC, parentTopicId: null, fieldRules: [{ fieldId: PROJECT, rule: 'HIDDEN' }] },
      ],
    );
    const contexts = new DefaultDomainContextFactory(new FakeClock(), ids);
    byAgent = new ChangeTicketCustomFields(tickets, statuses, forms, new TicketAccessPolicy(), new InMemoryUnitOfWork(), contexts);
    byCustomer = new ChangeMyTicketCustomFields(tickets, statuses, forms, new TicketAccessPolicy(), new InMemoryUnitOfWork(), contexts);
    ticketId = await store();
  });

  // ADR-0143 §7, §8: the customer adds and removes files, and an agent assigns them, in a later delivery (they need the link of a file to the field and the quota,
  // in the unit of work). Until then no change names a FILE field, so no value is written whose file is not in the field.
  describe('a FILE field (the files of a field change in a later delivery)', () => {
    const PLANS = '00000000-0000-7000-8000-00000000f105';
    const FILE_ID = '00000000-0000-7000-8000-00000000a105';

    beforeEach(() => {
      forms.define(PRODUCT, [aCustomField({ id: PROJECT, key: 'project' }), aCustomField({ id: PLANS, key: 'plans', type: 'FILE', maxFiles: 2 })], []);
    });

    it.each<[string, () => ActorRef, Record<string, unknown>]>([
      ['an agent giving files', () => agent('AGENT'), { plans: [FILE_ID] }],
      ['an agent clearing the field', () => agent('AGENT'), { plans: null }],
      ['an agent changing it with another field', () => agent('AGENT'), { plans: [FILE_ID], project: 'Maipú' }],
    ])('refuses %s as not available, writing nothing', async (_, actor, values) => {
      const refused = expectErr(await byAgent.execute({ actor: actor(), ticketId, values }), CustomFieldNotAvailableError);
      expect(refused.customFieldErrors).toEqual([{ key: 'plans', reason: 'NOT_AVAILABLE' }]);
      expect((await stored()).customFields).toEqual([{ fieldId: PROJECT, key: 'project', fill: 'MANUAL', value: 'Las Condes' }]);
      expect(tickets.outbox).toEqual([]);
    });

    it.each<[string, Record<string, unknown>]>([
      ['giving files', { plans: [FILE_ID] }],
      ['clearing the field', { plans: null }],
    ])('refuses the customer %s as not available, writing nothing', async (_, values) => {
      expect(expectErr(await byCustomer.execute({ actor: customer(), ticketId, values }), CustomFieldNotAvailableError).customFieldErrors).toEqual([{ key: 'plans', reason: 'NOT_AVAILABLE' }]);
      expect(tickets.outbox).toEqual([]);
    });

    it('still changes the other fields of the same ticket', async () => {
      const done = expectOk(await byAgent.execute({ actor: agent('AGENT'), ticketId, values: { project: 'Maipú' } }));
      expect(done.changed).toBe(true);
    });
  });

  describe('an agent', () => {
    it.each([
      ['an AGENT outside the owner team', agent('AGENT')],
      ['a SUPERVISOR', agent('SUPERVISOR')],
      ['a member of the owner team', agent('AGENT', [TEAM])],
    ])('with a role in the product edits the values (%s), recorded once with the agent as actor', async (_, actor) => {
      const done = expectOk(await byAgent.execute({ actor, ticketId, values: { platform: 'app', version: '4.2', internal: SECRET }, correlationId: 'corr-1' }));
      expect(done.changed).toBe(true);
      expect(done.customFields).toEqual([
        { fieldId: PROJECT, key: 'project', fill: 'MANUAL', value: 'Las Condes' },
        { fieldId: PLATFORM, key: 'platform', type: 'SELECT', fill: 'MANUAL', value: 'app', label: 'App móvil' },
        { fieldId: VERSION, key: 'version', type: 'TEXT', fill: 'MANUAL', value: '4.2' },
        { fieldId: INTERNAL, key: 'internal', type: 'TEXT', fill: 'MANUAL', value: SECRET },
      ]);
      expect((await stored()).customFields).toEqual(done.customFields);
      expect(tickets.outbox.map((e) => [e.type, e.actor, e.correlationId])).toEqual([['ticketing.ticket-custom-fields-changed', { type: 'AGENT', id: ADA }, 'corr-1']]);
    });

    it.each([
      ['an agent without a role in the product', agent(null)],
      ['an agent of another product', agent('PRODUCT_ADMIN', [TEAM], OTHER_PRODUCT)],
      ['another customer', customer(JOHN)],
    ])('is "not found" for %s', async (_, actor) => {
      expectErr(await byAgent.execute({ actor, ticketId, values: { platform: 'web' } }), TicketNotFoundError);
      expect(tickets.outbox).toEqual([]);
    });

    it('refuses the customer who owns the ticket: theirs is the other use case', async () => {
      expectErr(await byAgent.execute({ actor: customer(), ticketId, values: { platform: 'web' } }), CustomFieldsChangeNotAllowedError);
    });

    it('writes nothing for the values the ticket already has', async () => {
      expect(expectOk(await byAgent.execute({ actor: agent('AGENT'), ticketId, values: { project: 'Las Condes' } })).changed).toBe(false);
      expect(tickets.outbox).toEqual([]);
    });

    it('never clears a REQUIRED field and refuses a hidden one, per key, writing nothing', async () => {
      expect(expectErr(await byAgent.execute({ actor: agent('AGENT'), ticketId, values: { project: null } }), CustomFieldInvalidError).customFieldErrors).toEqual([{ key: 'project', reason: 'REQUIRED' }]);
      expect(expectErr(await byAgent.execute({ actor: agent('AGENT'), ticketId, values: { version: '4.2' } }), CustomFieldNotAvailableError).customFieldErrors).toEqual([{ key: 'version', reason: 'NOT_AVAILABLE' }]);
      expect(tickets.outbox).toEqual([]);
    });

    it('does not ask for the REQUIRED fields it does not name: a ticket opened without them takes a change of another field', async () => {
      ticketId = await store({ customFields: [] });
      expectOk(await byAgent.execute({ actor: agent('AGENT'), ticketId, values: { platform: 'web' } }));
    });

    it('edits a SOLVED ticket (§6), and answers 409 for a CLOSED or discarded one before reading the form', async () => {
      ticketId = await store({ state: { type: 'PRODUCT', statusId: SOLVED, statusCategory: 'SOLVED', workflowVersion: 1 } });
      expectOk(await byAgent.execute({ actor: agent('AGENT'), ticketId, values: { platform: 'web' } }));
      ticketId = await store({ state: { type: 'PRODUCT', statusId: CLOSED, statusCategory: 'CLOSED', workflowVersion: 1 } });
      const asked = forms.asked.length;
      expect(expectErr(await byAgent.execute({ actor: agent('AGENT'), ticketId, values: { ghost: 1 } }), TicketNotModifiableError).reason).toBe('CLOSED');
      expect(forms.asked).toHaveLength(asked);
    });

    it('keeps the stored values through a topic that hides them, and still refuses to change them there (§6)', async () => {
      ticketId = await store({ topicId: OTHER_TOPIC });
      expect((await stored()).customFields).toEqual([{ fieldId: PROJECT, key: 'project', fill: 'MANUAL', value: 'Las Condes' }]);
      expectErr(await byAgent.execute({ actor: agent('AGENT'), ticketId, values: { project: 'Ñuñoa' } }), CustomFieldNotAvailableError);
    });
  });

  describe('the customer', () => {
    it('edits the fields visible to them, recorded with the contact as actor, and reads back only those', async () => {
      const done = expectOk(await byCustomer.execute({ actor: customer(), ticketId, values: { project: 'Ñuñoa', platform: 'web' } }));
      expect(done.customFields).toEqual([
        { fieldId: PROJECT, key: 'project', type: 'TEXT', fill: 'MANUAL', value: 'Ñuñoa' },
        { fieldId: PLATFORM, key: 'platform', type: 'SELECT', fill: 'MANUAL', value: 'web', label: 'Web' },
      ]);
      expect(tickets.outbox.map((e) => [e.type, e.actor])).toEqual([['ticketing.ticket-custom-fields-changed', { type: 'CONTACT', id: JANE }]]);
      expect((await stored()).ticketState).toEqual({ type: 'PRODUCT', statusId: STATUS, statusCategory: 'NEW', workflowVersion: 1 }); // not a reply: nothing else moves
    });

    it('evaluates conditions again with the values after the change: the app shows its version, the web hides it', async () => {
      expectOk(await byCustomer.execute({ actor: customer(), ticketId, values: { platform: 'app', version: '4.2' } }));
      const hidden = expectErr(await byCustomer.execute({ actor: customer(), ticketId, values: { platform: 'web', version: '4.3' } }), CustomFieldNotAvailableError);
      expect(hidden.customFieldErrors).toEqual([{ key: 'version', reason: 'NOT_AVAILABLE' }]);
      // §6: once the app raised it to REQUIRED, it cannot be cleared while the app is chosen.
      expect(expectErr(await byCustomer.execute({ actor: customer(), ticketId, values: { version: null } }), CustomFieldInvalidError).customFieldErrors).toEqual([{ key: 'version', reason: 'REQUIRED' }]);
    });

    it('cannot touch a field not visible to them', async () => {
      expect(expectErr(await byCustomer.execute({ actor: customer(), ticketId, values: { internal: SECRET } }), CustomFieldNotAvailableError).customFieldErrors).toEqual([{ key: 'internal', reason: 'NOT_AVAILABLE' }]);
    });

    it.each([
      ['SOLVED', { state: { type: 'PRODUCT', statusId: SOLVED, statusCategory: 'SOLVED', workflowVersion: 1 } }],
      ['CLOSED', { state: { type: 'PRODUCT', statusId: CLOSED, statusCategory: 'CLOSED', workflowVersion: 1 } }],
      ['discarded', { state: { type: 'DISCARDED', reason: 'SPAM', discardedAt: new Date('2026-06-01T00:00:00Z'), previous: { statusId: STATUS, statusCategory: 'OPEN', workflowVersion: 1 } } }],
    ] as const)('is refused while the ticket is %s, without saying which', async (_, override) => {
      ticketId = await store(override);
      expectErr(await byCustomer.execute({ actor: customer(), ticketId, values: { platform: 'web' } }), CustomFieldsNotEditableError);
      expect(tickets.outbox).toEqual([]);
    });

    it.each([
      ['another customer', customer(JOHN)],
      ['an agent', agent('PRODUCT_ADMIN', [TEAM])],
    ])('is "not found" for %s', async (_, actor) => {
      expectErr(await byCustomer.execute({ actor, ticketId, values: { platform: 'web' } }), TicketNotFoundError);
    });
  });

  describe('HOST values (ADR-0118 §7)', () => {
    const WORK = '00000000-0000-7000-8000-00000000f105';
    const options = [{ value: 'prj_123', label: 'Obra Las Condes' }, { value: 'prj_456', label: 'Edificio Ñuñoa' }];

    beforeEach(async () => {
      forms.define(PRODUCT, [aCustomField({ id: WORK, key: 'workSite', type: 'SELECT', source: 'HOST' })]);
      ticketId = await store({ customFields: [{ fieldId: WORK, key: 'workSite', type: 'SELECT', fill: 'MANUAL', value: 'prj_123', label: 'Obra Las Condes' }] });
    });

    it('lets an agent, who has no list of the customer\'s options, correct the value and the label, recorded in the history', async () => {
      const done = expectOk(await byAgent.execute({ actor: agent('AGENT'), ticketId, values: { workSite: { value: 'prj_123', label: 'Obra Las Condes (norte)' } } }));
      expect(done.customFields).toEqual([{ fieldId: WORK, key: 'workSite', type: 'SELECT', fill: 'MANUAL', value: 'prj_123', label: 'Obra Las Condes (norte)' }]);
      expect(forms.asked.at(-1)?.hostOptions).toBe('LABELLED');
      expect(tickets.outbox.map((e) => e.type)).toEqual(['ticketing.ticket-custom-fields-changed']);
      const bare = expectErr(await byAgent.execute({ actor: agent('AGENT'), ticketId, values: { workSite: 'prj_456' } }), CustomFieldInvalidError);
      expect(bare.customFieldErrors).toEqual([{ key: 'workSite', reason: 'TYPE' }]);
    });

    it('lets the customer choose another option of the token of the request, with the token\'s label, and nothing outside it', async () => {
      const done = expectOk(await byCustomer.execute({ actor: customer(), ticketId, values: { workSite: 'prj_456' }, hostOptions: { workSite: options } }));
      expect(done.customFields).toEqual([{ fieldId: WORK, key: 'workSite', type: 'SELECT', fill: 'MANUAL', value: 'prj_456', label: 'Edificio Ñuñoa' }]);
      expect(expectErr(await byCustomer.execute({ actor: customer(), ticketId, values: { workSite: 'prj_999' }, hostOptions: { workSite: options } }), CustomFieldInvalidError).customFieldErrors).toEqual([{ key: 'workSite', reason: 'NOT_AN_OPTION' }]);
      // Without options in the token the field is not in the customer's form: not editable, its value kept.
      expect(expectErr(await byCustomer.execute({ actor: customer(), ticketId, values: { workSite: 'prj_123' } }), CustomFieldNotAvailableError).customFieldErrors).toEqual([{ key: 'workSite', reason: 'NOT_AVAILABLE' }]);
    });
  });

  describe('MULTI_SELECT values (ADR-0118 §2, Q8)', () => {
    const MODULES = '00000000-0000-7000-8000-00000000f106';
    const SITES = '00000000-0000-7000-8000-00000000f107';
    const sites = [{ value: 'prj_123', label: 'Obra Las Condes' }, { value: 'prj_456', label: 'Edificio Ñuñoa' }];

    beforeEach(async () => {
      forms.define(PRODUCT, [
        aCustomField({ id: MODULES, key: 'modules', type: 'MULTI_SELECT', options: [{ value: 'planos', label: 'Planos' }, { value: 'costos', label: 'Costos' }] }),
        aCustomField({ id: SITES, key: 'sites', type: 'MULTI_SELECT', source: 'HOST' }),
      ]);
      ticketId = await store({
        customFields: [
          { fieldId: MODULES, key: 'modules', type: 'MULTI_SELECT', fill: 'MANUAL', value: ['planos'], label: ['Planos'] },
          { fieldId: SITES, key: 'sites', type: 'MULTI_SELECT', fill: 'MANUAL', value: ['prj_123'], label: ['Obra Las Condes'] },
        ],
      });
    });

    it('lets the customer choose other options, a HOST one among the token\'s, recorded with the lists before and after', async () => {
      const done = expectOk(await byCustomer.execute({ actor: customer(), ticketId, values: { modules: ['costos', 'planos'], sites: ['prj_456', 'prj_123'] }, hostOptions: { sites } }));
      expect(done.customFields).toEqual([
        { fieldId: MODULES, key: 'modules', type: 'MULTI_SELECT', fill: 'MANUAL', value: ['costos', 'planos'], label: ['Costos', 'Planos'] },
        { fieldId: SITES, key: 'sites', type: 'MULTI_SELECT', fill: 'MANUAL', value: ['prj_456', 'prj_123'], label: ['Edificio Ñuñoa', 'Obra Las Condes'] },
      ]);
      expect(tickets.outbox[0]?.payload).toMatchObject({ changes: [{ key: 'modules', from: { value: ['planos'], label: ['Planos'] }, to: { value: ['costos', 'planos'], label: ['Costos', 'Planos'] } }, { key: 'sites' }] });
    });

    it('writes nothing for the same list, and clears the field with null', async () => {
      expect(expectOk(await byAgent.execute({ actor: agent('AGENT'), ticketId, values: { modules: ['planos'] } })).changed).toBe(false);
      const cleared = expectOk(await byAgent.execute({ actor: agent('AGENT'), ticketId, values: { modules: null } }));
      expect(cleared.customFields.map((v) => v.key)).toEqual(['sites']);
      expect(expectErr(await byAgent.execute({ actor: agent('AGENT'), ticketId, values: { modules: [] } }), CustomFieldInvalidError).customFieldErrors).toEqual([{ key: 'modules', reason: 'EMPTY' }]);
    });

    it('lets an agent correct a HOST MULTI_SELECT with a list of { value, label }', async () => {
      const done = expectOk(await byAgent.execute({ actor: agent('AGENT'), ticketId, values: { sites: [{ value: 'prj_123', label: 'Obra Las Condes (norte)' }, { value: 'prj_9', label: 'Obra nueva' }] } }));
      expect(done.customFields.find((v) => v.key === 'sites')).toEqual({ fieldId: SITES, key: 'sites', type: 'MULTI_SELECT', fill: 'MANUAL', value: ['prj_123', 'prj_9'], label: ['Obra Las Condes (norte)', 'Obra nueva'] });
    });
  });

  describe('CONTEXT values (ADR-0118 §8: agents read them, nobody edits them, the customer never sees them)', () => {
    const BUILD = '00000000-0000-7000-8000-00000000f106';
    const build = { fieldId: BUILD, key: 'appBuild', type: 'TEXT', fill: 'CONTEXT', trust: 'TOKEN', value: '4.2.1' } as const;

    beforeEach(async () => {
      forms.define(PRODUCT, [aCustomField({ id: PROJECT, key: 'project' }), aCustomField({ id: BUILD, key: 'appBuild', fill: 'CONTEXT', trust: 'TOKEN', visibleToCustomer: false })]);
      ticketId = await store({ customFields: [{ fieldId: PROJECT, key: 'project', fill: 'MANUAL', value: 'Las Condes' }, build] });
    });

    it('refuses an agent\'s change or clearing of a CONTEXT value, and keeps it through a change of another field', async () => {
      for (const appBuild of ['5.0.0', null]) {
        expect(expectErr(await byAgent.execute({ actor: agent('AGENT'), ticketId, values: { appBuild } }), CustomFieldNotAvailableError).customFieldErrors).toEqual([{ key: 'appBuild', reason: 'NOT_AVAILABLE' }]);
      }
      const done = expectOk(await byAgent.execute({ actor: agent('AGENT'), ticketId, values: { project: 'Ñuñoa' } }));
      expect(done.customFields).toContainEqual(build);
    });

    it('never answers the customer a CONTEXT value nor lets them touch it', async () => {
      const done = expectOk(await byCustomer.execute({ actor: customer(), ticketId, values: { project: 'Ñuñoa' } }));
      expect(done.customFields.map((v) => v.key)).toEqual(['project']);
      expect((await stored()).customFields).toContainEqual(build);
      expect(expectErr(await byCustomer.execute({ actor: customer(), ticketId, values: { appBuild: 'x' } }), CustomFieldNotAvailableError).customFieldErrors).toEqual([{ key: 'appBuild', reason: 'NOT_AVAILABLE' }]);
    });
  });
});
