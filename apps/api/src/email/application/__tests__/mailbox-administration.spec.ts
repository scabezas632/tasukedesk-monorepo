import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemorySupportMailboxRepository } from '../../../../test/in-memory/in-memory-support-mailbox.repository.js';
import { actors, FakeMailboxProducts, OTHER_PRODUCT, PRODUCT } from '../../../../test/support/email-world.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { InvalidMailboxDataError, MailboxAddressTakenError, MailboxAdministrationNotAllowedError, MailboxAlreadyExistsError, MailboxNotFoundError } from '../../domain/email.errors.js';
import { ListMailboxes } from '../list-mailboxes.js';
import { RegisterMailbox } from '../register-mailbox.js';
import { UpdateMailbox } from '../update-mailbox.js';

describe('mailbox administration (ADR-0048 §2-3)', () => {
  let mailboxes: InMemorySupportMailboxRepository;
  let register: RegisterMailbox;
  let update: UpdateMailbox;
  let list: ListMailboxes;
  beforeEach(() => {
    mailboxes = new InMemorySupportMailboxRepository();
    const contexts = new DefaultDomainContextFactory(new FakeClock(new Date('2026-10-12T10:00:00.000Z')), new FakeIdGenerator());
    register = new RegisterMailbox(mailboxes, new FakeMailboxProducts(), contexts);
    update = new UpdateMailbox(mailboxes, contexts);
    list = new ListMailboxes(mailboxes, { lastSyncOf: () => Promise.resolve(new Map()) });
  });

  describe('RegisterMailbox', () => {
    it('registers the mailbox of a product, not connected yet, and records it', async () => {
      const { mailboxId } = expectOk(await register.execute({ actor: actors.productAdmin, address: 'Soporte@acme.example.com', aliases: ['ayuda@acme.example.com'], productId: PRODUCT }));
      expect((await mailboxes.findById(mailboxId)).unwrap().toSnapshot()).toMatchObject({ address: 'soporte@acme.example.com', aliases: ['ayuda@acme.example.com'], productId: PRODUCT, status: 'NOT_CONNECTED', plusAddressing: false });
      expect(mailboxes.outbox.map((event) => event.type)).toEqual(['email.mailbox-registered']);
    });

    it('registers the default mailbox of the organization for its administrator only (P8)', async () => {
      expectErr(await register.execute({ actor: actors.productAdmin, address: 'contacto@acme.example.com', productId: null }), MailboxAdministrationNotAllowedError);
      expectOk(await register.execute({ actor: actors.tenantAdmin, address: 'contacto@acme.example.com', productId: null, plusAddressing: true }));
      expect((await mailboxes.findDefault()).unwrap().plusAddressing).toBe(true);
    });

    it.each<[string, ActorRef]>([
      ['a supervisor of the product', actors.supervisor],
      ['the admin of another product', actors.otherAdmin],
      ['a customer', { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: '00000000-0000-7000-8000-0000000000c1', productId: PRODUCT, companyScope: false }],
    ])('refuses %s and writes nothing', async (_, actor) => {
      expectErr(await register.execute({ actor, address: 'soporte@acme.example.com', productId: PRODUCT }), MailboxAdministrationNotAllowedError);
      expect(await mailboxes.list()).toEqual([]);
    });

    it('refuses a product the organization does not have, a second mailbox for a product and an address taken anywhere', async () => {
      expect(expectErr(await register.execute({ actor: actors.tenantAdmin, address: 'soporte@acme.example.com', productId: '00000000-0000-7000-8000-0000000000ff' }), InvalidMailboxDataError).field).toBe('productId');
      expect(expectErr(await register.execute({ actor: actors.tenantAdmin, address: 'soporte@acme.example.com', productId: 'not-an-id' }), InvalidMailboxDataError).field).toBe('productId');
      expectOk(await register.execute({ actor: actors.tenantAdmin, address: 'soporte@acme.example.com', productId: PRODUCT }));
      expectErr(await register.execute({ actor: actors.tenantAdmin, address: 'otro@acme.example.com', productId: PRODUCT }), MailboxAlreadyExistsError);
      expectErr(await register.execute({ actor: actors.tenantAdmin, address: 'soporte@acme.example.com', productId: OTHER_PRODUCT }), MailboxAddressTakenError);
    });

    it('refuses an address that is not one, naming the field', async () => {
      expect(expectErr(await register.execute({ actor: actors.tenantAdmin, address: 'soporte', productId: PRODUCT }), InvalidMailboxDataError).field).toBe('address');
    });
  });

  describe('UpdateMailbox', () => {
    it('changes the aliases and the subaddress option for whoever manages the mailbox', async () => {
      const { mailboxId } = expectOk(await register.execute({ actor: actors.tenantAdmin, address: 'soporte@acme.example.com', productId: PRODUCT }));
      expectOk(await update.execute({ actor: actors.productAdmin, mailboxId, aliases: ['ayuda@acme.example.com'], plusAddressing: true }));
      expect((await mailboxes.findById(mailboxId)).unwrap().toSnapshot()).toMatchObject({ aliases: ['ayuda@acme.example.com'], plusAddressing: true });
      expectErr(await update.execute({ actor: actors.otherAdmin, mailboxId, plusAddressing: true }), MailboxNotFoundError); // not theirs: not found, it tells nothing
    });

    it('answers not found for an unknown mailbox or one that is not an id', async () => {
      expectErr(await update.execute({ actor: actors.tenantAdmin, mailboxId: '00000000-0000-7000-8000-0000000000ee', plusAddressing: false }), MailboxNotFoundError);
      expectErr(await update.execute({ actor: actors.tenantAdmin, mailboxId: 'nope', plusAddressing: false }), MailboxNotFoundError);
    });
  });

  describe('ListMailboxes', () => {
    it('lists every mailbox for the administrator and only its products\' for a product admin', async () => {
      const own = expectOk(await register.execute({ actor: actors.tenantAdmin, address: 'soporte@acme.example.com', productId: PRODUCT }));
      expectOk(await register.execute({ actor: actors.tenantAdmin, address: 'otro@acme.example.com', productId: OTHER_PRODUCT }));
      expectOk(await register.execute({ actor: actors.tenantAdmin, address: 'contacto@acme.example.com', productId: null }));
      expect(expectOk(await list.execute({ actor: actors.tenantAdmin })).map((row) => row.address)).toEqual(['soporte@acme.example.com', 'otro@acme.example.com', 'contacto@acme.example.com']);
      const rows = expectOk(await list.execute({ actor: actors.productAdmin }));
      expect(rows).toEqual([
        { id: own.mailboxId, address: 'soporte@acme.example.com', aliases: [], productId: PRODUCT, isDefault: false, plusAddressing: false, mode: 'ACTIVE', status: 'NOT_CONNECTED', connectedAt: null, disconnectedAt: null, disconnectReason: null, lastSyncAt: null },
      ]);
      expect(JSON.stringify(rows)).not.toContain('refresh');
      expectErr(await list.execute({ actor: actors.supervisor }), MailboxAdministrationNotAllowedError);
    });
  });
});
