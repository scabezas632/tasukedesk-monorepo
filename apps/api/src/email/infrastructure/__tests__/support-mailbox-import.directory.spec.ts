import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemorySupportMailboxRepository } from '../../../../test/in-memory/in-memory-support-mailbox.repository.js';
import { expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { SealedSecret } from '../../../shared/kernel/sealed-secret.js';
import { SupportMailbox } from '../../domain/support-mailbox.js';
import { SupportMailboxImportDirectory } from '../support-mailbox-import.directory.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000a1';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000a2';
const ADMIN = '00000000-0000-7000-8000-00000000ad01';

// ADR-0078 §3, §6: the mailbox the mapping names for a product is the one its replies leave from, so it must be that product's and connected.
describe('SupportMailboxImportDirectory (ADR-0078 §3)', () => {
  let mailboxes: InMemorySupportMailboxRepository;
  let directory: SupportMailboxImportDirectory;
  const factory = new DefaultDomainContextFactory(new FakeClock(new Date('2026-10-22T10:00:00.000Z')), new FakeIdGenerator());
  const ctx = () => factory.create({ actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADMIN, tenantAdmin: true, memberships: [], teamIds: [] } });
  const add = async (address: string, productId: string | null, connected: boolean): Promise<void> => {
    const mailbox = expectOk(SupportMailbox.register({ address, aliases: address.startsWith('soporte') ? ['ayuda@acme.example.com'] : [], productId }, ctx()));
    if (connected) mailbox.connect('v1.sealed' as SealedSecret, ctx());
    expectOk(await mailboxes.save(mailbox));
  };

  beforeEach(async () => {
    mailboxes = new InMemorySupportMailboxRepository();
    directory = new SupportMailboxImportDirectory(mailboxes);
    await add('soporte@acme.example.com', PRODUCT, true);
    await add('cobros@acme.example.com', OTHER_PRODUCT, false);
    await add('general@acme.example.com', null, true);
  });

  it('accepts the connected mailbox of the product by its address or an alias, whatever the case', async () => {
    expect(await directory.isConnectedMailboxOf(PRODUCT, ' Soporte@ACME.example.com ')).toBe(true);
    expect(await directory.isConnectedMailboxOf(PRODUCT, 'ayuda@acme.example.com')).toBe(true);
  });

  it.each([
    ['an address no mailbox has', PRODUCT, 'nadie@acme.example.com'],
    ['the default mailbox, which belongs to no product', PRODUCT, 'general@acme.example.com'],
    ['the mailbox of another product', OTHER_PRODUCT, 'soporte@acme.example.com'],
    ['a mailbox of the product that is not connected', OTHER_PRODUCT, 'cobros@acme.example.com'],
    ['a product that is not an id', 'acme', 'soporte@acme.example.com'],
  ])('refuses %s', async (_, productId, address) => {
    expect(await directory.isConnectedMailboxOf(productId, address)).toBe(false);
  });
});
