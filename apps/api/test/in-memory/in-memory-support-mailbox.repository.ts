import type { MailboxAddressDirectory, MailboxAddressRecording } from '../../src/email/application/ports/mailbox-address.directory.js';
import { MailboxAddressTakenError, MailboxAlreadyExistsError } from '../../src/email/domain/email.errors.js';
import { SupportMailbox } from '../../src/email/domain/support-mailbox.js';
import type { SupportMailboxSnapshot } from '../../src/email/domain/support-mailbox.js';
import type { SupportMailboxRepository } from '../../src/email/domain/support-mailbox.repository.js';
import { ConcurrencyError } from '../../src/shared/kernel/domain-error.js';
import type { DomainEvent } from '../../src/shared/kernel/domain-event.js';
import { Err, None, Ok, Some } from '../../src/shared/kernel/result.js';
import type { Option, Result } from '../../src/shared/kernel/result.js';
import type { TenantId } from '../../src/shared/kernel/tenant-id.js';
import { testTenants } from '../support/tenant.js';
import { TenantRows } from './tenant-rows.js';

/** The addresses of every mailbox of every tenant, as the global directory keeps them (ADR-0048 §3). */
export class InMemoryMailboxAddressDirectory implements MailboxAddressDirectory {
  readonly entries = new Map<string, { readonly tenantId: TenantId; readonly mailboxId: string }>();

  record(mailboxId: string, addresses: readonly string[]): Promise<MailboxAddressRecording> {
    const tenantId = testTenants.current();
    if (addresses.some((address) => { const held = this.entries.get(address); return held !== undefined && held.mailboxId !== mailboxId; })) return Promise.resolve('ADDRESS_TAKEN');
    for (const [address, entry] of [...this.entries]) if (entry.mailboxId === mailboxId && !addresses.includes(address)) this.entries.delete(address);
    for (const address of addresses) this.entries.set(address, { tenantId, mailboxId });
    return Promise.resolve('RECORDED');
  }

  isMailboxAddress(address: string): Promise<boolean> {
    return Promise.resolve(this.entries.has(address));
  }
}

/** Same contract as the Mongo repository: one mailbox per product, one default mailbox per tenant, every address unique in the installation. */
export class InMemorySupportMailboxRepository implements SupportMailboxRepository {
  private readonly rows = new TenantRows<SupportMailboxSnapshot>();
  readonly outbox: DomainEvent[] = [];

  constructor(readonly directory: InMemoryMailboxAddressDirectory = new InMemoryMailboxAddressDirectory()) {}

  findById(id: string): Promise<Option<SupportMailbox>> {
    const row = this.rows.get(id);
    return Promise.resolve(row === undefined ? None : Some(SupportMailbox.fromSnapshot(row)));
  }

  findByProduct(productId: string): Promise<Option<SupportMailbox>> {
    return Promise.resolve(this.first((row) => row.productId === productId));
  }

  findDefault(): Promise<Option<SupportMailbox>> {
    return Promise.resolve(this.first((row) => row.productId === null));
  }

  list(): Promise<SupportMailbox[]> {
    return Promise.resolve(this.ordered().map((row) => SupportMailbox.fromSnapshot(row)));
  }

  async save(mailbox: SupportMailbox): Promise<Result<void, ConcurrencyError | MailboxAddressTakenError | MailboxAlreadyExistsError>> {
    const snapshot = mailbox.toSnapshot();
    if ((this.rows.get(snapshot.id)?.version ?? 0) !== snapshot.version) return Err(new ConcurrencyError('SupportMailbox', snapshot.id));
    const others = this.rows.values().filter((row) => row.id !== snapshot.id);
    if (others.some((row) => row.productId === snapshot.productId)) return Err(new MailboxAlreadyExistsError(snapshot.productId === null ? 'DEFAULT' : 'PRODUCT'));
    if ((await this.directory.record(snapshot.id, mailbox.addresses())) === 'ADDRESS_TAKEN') return Err(new MailboxAddressTakenError());
    this.rows.set(snapshot.id, { ...snapshot, version: snapshot.version + 1 });
    this.outbox.push(...mailbox.pullEvents());
    return Ok(undefined);
  }

  private first(match: (row: SupportMailboxSnapshot) => boolean): Option<SupportMailbox> {
    const row = this.ordered().find(match);
    return row === undefined ? None : Some(SupportMailbox.fromSnapshot(row));
  }

  private ordered(): SupportMailboxSnapshot[] {
    return this.rows.values().sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id));
  }
}
