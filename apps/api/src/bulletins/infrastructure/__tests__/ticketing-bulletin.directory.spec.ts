import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryBulletinStore } from '../../../../test/in-memory/in-memory-bulletin.store.js';
import { expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { CustomerBulletin } from '../../application/customer-bulletins.js';
import { Bulletin } from '../../domain/bulletin.js';
import { TicketingBulletinDirectory } from '../ticketing-bulletin.directory.js';

const COMPONENT = '019a0000-0000-7000-8000-0000000000c1';
const NOTHING = '019a0000-0000-7000-8000-0000000000ff';

/** ADR-0173 §4, §5: what ticketing asks of a bulletin before it links a ticket to it. */
describe('TicketingBulletinDirectory', () => {
  const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
  const ctx = () => contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
  const customer = { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: NOTHING, productId: NOTHING, companyScope: false } as const satisfies ActorRef;
  const nothingShown = { execute: () => Promise.resolve([]) };
  let logger: FakeAppLogger;
  beforeEach(() => {
    logger = new FakeAppLogger();
  });

  it('takes one that is published, open or closed, in any spelling of its id; never a draft, one that does not exist nor a value that is no id', async () => {
    const store = new InMemoryBulletinStore();
    const incident = async (upTo: 'DRAFT' | 'OPEN' | 'CLOSED'): Promise<string> => {
      const input = { kind: 'INCIDENT', title: 'No se puede ingresar', components: [{ componentId: COMPONENT, impact: 'DOWN' }], audience: { kind: 'ALL' }, startedAt: null, stage: 'INVESTIGATING', text: 'Lo vemos.' } as const;
      const bulletin = expectOk(Bulletin.draft(input, { component: () => true, company: () => true }, ctx()));
      if (upTo !== 'DRAFT') expectOk(bulletin.publish(() => true, ctx()));
      if (upTo === 'CLOSED') expectOk(bulletin.post({ stage: 'RESOLVED', text: 'Listo' }, ctx()));
      await store.save(bulletin);
      return bulletin.id;
    };
    const directory = new TicketingBulletinDirectory(store, nothingShown, logger);
    const [open, closed, draft] = [await incident('OPEN'), await incident('CLOSED'), await incident('DRAFT')];
    const taken = await Promise.all([open, open.toUpperCase(), closed, draft, NOTHING, 'the outage'].map((id) => directory.isPublished(id)));
    expect(taken).toEqual([true, true, true, false, false, false]);
  });

  it('asks the reading of the widget what this customer is shown, and never decides it apart', async () => {
    const execute = vi.fn(() => Promise.resolve([{ id: COMPONENT } as CustomerBulletin]));
    const directory = new TicketingBulletinDirectory(new InMemoryBulletinStore(), { execute }, logger);
    expect([await directory.isShownTo(customer, COMPONENT), await directory.isShownTo(customer, NOTHING)]).toEqual([true, false]);
    expect(execute.mock.calls).toEqual([[{ actor: customer }], [{ actor: customer }]]);
    expect(logger.lines()).toEqual([]);
  });

  // §4: «Nunca bloquea.»
  it('says that nothing is shown when that reading fails, so the ticket is opened all the same, and leaves a line without what the fault carried', async () => {
    const directory = new TicketingBulletinDirectory(new InMemoryBulletinStore(), { execute: () => Promise.reject(new TypeError('jane@example.com')) }, logger);
    expect(await directory.isShownTo(customer, COMPONENT)).toBe(false);
    expect(logger.lines()).toEqual([{ event: 'ticket_bulletin_reading_failed', fields: { bulletinId: COMPONENT, errorName: 'TypeError' } }]);
  });

  it('lets a fault through to the agent who links a ticket: they can try again', async () => {
    const directory = new TicketingBulletinDirectory({ findById: () => Promise.reject(new Error('unavailable')) }, nothingShown, logger);
    await expect(directory.isPublished(COMPONENT)).rejects.toThrow('unavailable');
  });
});
