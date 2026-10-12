import { beforeEach, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../../test/support/result.js';
import { contextOfCurrentTenant, inTenant, OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../../shared/kernel/domain-error.js';
import type { SealedSecret } from '../../../../shared/kernel/sealed-secret.js';
import type { MailboxAddressDirectory } from '../../../application/ports/mailbox-address.directory.js';
import { MailboxAddressTakenError, MailboxAlreadyExistsError } from '../../../domain/email.errors.js';
import { SupportMailbox } from '../../../domain/support-mailbox.js';
import type { RegisterMailboxInput } from '../../../domain/support-mailbox.js';
import type { SupportMailboxRepository } from '../../../domain/support-mailbox.repository.js';

export interface SupportMailboxRepositoryWorld {
  readonly repository: SupportMailboxRepository;
  readonly directory: MailboxAddressDirectory;
  reset(): Promise<void>;
}

const PRODUCT = '00000000-0000-7000-8000-0000000000a1';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000a2';

/** The suite both the in-memory and the Mongo repository must pass (tdd-workflow, contract tests). */
export function supportMailboxRepositoryContract(make: () => Promise<SupportMailboxRepositoryWorld>): void {
  let world: SupportMailboxRepositoryWorld;
  let clock: FakeClock;
  let ids: FakeIdGenerator;
  const ctx = (): DomainContext => contextOfCurrentTenant(new DefaultDomainContextFactory(clock, ids).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }));
  beforeEach(async () => {
    world = await make();
    await world.reset();
    clock = new FakeClock(new Date('2026-10-12T10:00:00.000Z'));
    ids = new FakeIdGenerator();
  });
  const aMailbox = (overrides: Partial<RegisterMailboxInput> = {}): SupportMailbox =>
    expectOk(SupportMailbox.register({ address: 'soporte@acme.example.com', aliases: [], productId: PRODUCT, ...overrides }, ctx()));
  const reload = async (mailbox: SupportMailbox): Promise<SupportMailbox> => (await world.repository.findById(mailbox.id)).unwrap();

  it('saves and reloads a mailbox with its version, and finds it by product', async () => {
    const mailbox = aMailbox({ aliases: ['ayuda@acme.example.com'] });
    expectOk(await world.repository.save(mailbox));
    const stored = await reload(mailbox);
    expect(stored.toSnapshot()).toEqual({ ...mailbox.toSnapshot(), version: 1 });
    expect((await world.repository.findByProduct(PRODUCT)).unwrap().id).toBe(mailbox.id);
    expect((await world.repository.findByProduct(OTHER_PRODUCT)).isNone()).toBe(true);
    expect((await world.repository.findDefault()).isNone()).toBe(true);
  });

  it('keeps the sealed token of a connected mailbox, and drops it once disconnected', async () => {
    const mailbox = aMailbox();
    expectOk(await world.repository.save(mailbox));
    const loaded = await reload(mailbox);
    loaded.connect('v1.k.sealed' as SealedSecret, ctx());
    expectOk(await world.repository.save(loaded));
    expect((await reload(mailbox)).refreshToken).toBe('v1.k.sealed');
    const again = await reload(mailbox);
    again.disconnect('REVOKED', ctx());
    expectOk(await world.repository.save(again));
    expect((await reload(mailbox)).toSnapshot()).toMatchObject({ status: 'DISCONNECTED', refreshToken: null, disconnectReason: 'REVOKED' });
  });

  it('refuses a stale write', async () => {
    const mailbox = aMailbox();
    expectOk(await world.repository.save(mailbox));
    const [first, second] = [await reload(mailbox), await reload(mailbox)];
    first.update({ plusAddressing: false }, ctx());
    second.update({ aliases: ['b@acme.example.com'] }, ctx());
    expectOk(await world.repository.save(first));
    expectErr(await world.repository.save(second), ConcurrencyError);
  });

  it('lists the mailboxes of the organization, oldest first, and finds the default one', async () => {
    const product = aMailbox();
    clock.advance({ minutes: 1 });
    const fallback = aMailbox({ address: 'contacto@acme.example.com', productId: null });
    expectOk(await world.repository.save(product));
    expectOk(await world.repository.save(fallback));
    expect((await world.repository.list()).map((mailbox) => mailbox.id)).toEqual([product.id, fallback.id]);
    expect((await world.repository.findDefault()).unwrap().id).toBe(fallback.id);
  });

  it('gives a product one mailbox and an organization one default mailbox', async () => {
    expectOk(await world.repository.save(aMailbox()));
    expect(expectErr(await world.repository.save(aMailbox({ address: 'otro@acme.example.com' })), MailboxAlreadyExistsError).scope).toBe('PRODUCT');
    expectOk(await world.repository.save(aMailbox({ address: 'contacto@acme.example.com', productId: null })));
    expect(expectErr(await world.repository.save(aMailbox({ address: 'info@acme.example.com', productId: null })), MailboxAlreadyExistsError).scope).toBe('DEFAULT');
  });

  it('keeps an address unique in the whole installation, aliases included, and writes nothing when one is taken', async () => {
    expectOk(await world.repository.save(aMailbox({ aliases: ['ayuda@acme.example.com'] })));
    expectErr(await world.repository.save(aMailbox({ address: 'ayuda@acme.example.com', productId: OTHER_PRODUCT })), MailboxAddressTakenError);
    await inTenant(OTHER_TENANT_ID, async () => {
      expectErr(await world.repository.save(aMailbox({ address: 'otro@acme.example.com', aliases: ['soporte@acme.example.com'] })), MailboxAddressTakenError);
      expect(await world.repository.list()).toEqual([]);
    });
    expect(await world.directory.isMailboxAddress('otro@acme.example.com')).toBe(false);
    expect(await world.directory.isMailboxAddress('ayuda@acme.example.com')).toBe(true);
  });

  it('frees an alias the mailbox no longer has', async () => {
    const mailbox = aMailbox({ aliases: ['ayuda@acme.example.com'] });
    expectOk(await world.repository.save(mailbox));
    const loaded = await reload(mailbox);
    loaded.update({ aliases: [] }, ctx());
    expectOk(await world.repository.save(loaded));
    expect(await world.directory.isMailboxAddress('ayuda@acme.example.com')).toBe(false);
    expectOk(await world.repository.save(aMailbox({ address: 'ayuda@acme.example.com', productId: OTHER_PRODUCT })));
  });

  it('never shows a mailbox of another organization', async () => {
    const mailbox = aMailbox();
    expectOk(await world.repository.save(mailbox));
    await inTenant(OTHER_TENANT_ID, async () => {
      expect((await world.repository.findById(mailbox.id)).isNone()).toBe(true);
      expect((await world.repository.findByProduct(PRODUCT)).isNone()).toBe(true);
      expect(await world.repository.list()).toEqual([]);
    });
  });
}
