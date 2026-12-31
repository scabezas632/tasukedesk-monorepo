import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemorySupportMailboxRepository } from '../../../../test/in-memory/in-memory-support-mailbox.repository.js';
import { expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { SealedSecret } from '../../../shared/kernel/sealed-secret.js';
import { SupportMailbox } from '../../domain/support-mailbox.js';
import { SupportProductMailboxDirectory } from '../support-product-mailbox.directory.js';

const CONNECTED = '00000000-0000-7000-8000-0000000000a1';
const NOT_CONNECTED = '00000000-0000-7000-8000-0000000000a2';
const DISCONNECTED = '00000000-0000-7000-8000-0000000000a3';
const WITHOUT_MAILBOX = '00000000-0000-7000-8000-0000000000a4';
const READ_ONLY = '00000000-0000-7000-8000-0000000000a5';
const ADMIN = '00000000-0000-7000-8000-00000000ad01';

// ADR-0095 §2 (`DESTINATION_HAS_NO_MAILBOX`): an e-mail ticket moves only to a product whose own mailbox is connected and may send (not READ_ONLY), the one its
// notice and replies leave from (decision of 2026-11-14).
describe('SupportProductMailboxDirectory (ADR-0095 §2)', () => {
  let mailboxes: InMemorySupportMailboxRepository;
  let directory: SupportProductMailboxDirectory;
  const factory = new DefaultDomainContextFactory(new FakeClock(new Date('2026-11-14T10:00:00.000Z')), new FakeIdGenerator());
  const ctx = () => factory.create({ actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADMIN, tenantAdmin: true, memberships: [], teamIds: [] } });
  const add = async (address: string, productId: string | null, state: 'CONNECTED' | 'NOT_CONNECTED' | 'DISCONNECTED' | 'READ_ONLY'): Promise<void> => {
    const mailbox = expectOk(SupportMailbox.register({ address, aliases: [], productId }, ctx()));
    if (state !== 'NOT_CONNECTED') mailbox.connect('v1.sealed' as SealedSecret, ctx());
    if (state === 'DISCONNECTED') mailbox.disconnect('BY_ADMIN', ctx());
    if (state === 'READ_ONLY') expectOk(mailbox.update({ mode: 'READ_ONLY' }, ctx()));
    expectOk(await mailboxes.save(mailbox));
  };

  beforeEach(async () => {
    mailboxes = new InMemorySupportMailboxRepository();
    directory = new SupportProductMailboxDirectory(mailboxes);
    await add('soporte@acme.example.com', CONNECTED, 'CONNECTED');
    await add('cobros@acme.example.com', NOT_CONNECTED, 'NOT_CONNECTED');
    await add('ventas@acme.example.com', DISCONNECTED, 'DISCONNECTED');
    await add('general@acme.example.com', null, 'CONNECTED');
    await add('sombra@acme.example.com', READ_ONLY, 'READ_ONLY');
  });

  it('says the address of a mailbox by its id, connected or not, and nothing for one that does not exist (ADR-0191 §7)', async () => {
    const mailbox = (await mailboxes.findByProduct(DISCONNECTED)).unwrap();
    expect(await directory.addressOf(mailbox.id)).toBe('ventas@acme.example.com');
    expect([await directory.addressOf(WITHOUT_MAILBOX), await directory.addressOf('not an id')]).toEqual([null, null]);
  });

  it('says yes for a product whose own mailbox is connected, in any letter case of its id', async () => {
    expect(await directory.hasConnectedMailbox(CONNECTED)).toBe(true);
    expect(await directory.hasConnectedMailbox(CONNECTED.toUpperCase())).toBe(true);
  });

  it.each([
    ['a mailbox that was never connected', NOT_CONNECTED],
    ['a mailbox that was disconnected', DISCONNECTED],
    ['a connected mailbox in READ_ONLY mode, which never sends to a customer', READ_ONLY],
    ['a product with no mailbox of its own (the default one belongs to no product)', WITHOUT_MAILBOX],
    ['a value that is not an id', 'acme'],
  ])('says no for %s', async (_, productId) => {
    expect(await directory.hasConnectedMailbox(productId)).toBe(false);
  });
});
