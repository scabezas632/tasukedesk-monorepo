import type { AggregateWriter } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import { isDuplicateKeyOn } from '../../../shared/infrastructure/persistence/mongo-errors.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err, None, Some } from '../../../shared/kernel/result.js';
import type { Option, Result } from '../../../shared/kernel/result.js';
import type { SealedSecret } from '../../../shared/kernel/sealed-secret.js';
import type { MailboxAddressDirectory } from '../../application/ports/mailbox-address.directory.js';
import { MailboxAddressTakenError, MailboxAlreadyExistsError } from '../../domain/email.errors.js';
import { MAILBOX_STATUSES, MailboxMode, SupportMailbox } from '../../domain/support-mailbox.js';
import type { DisconnectReason, MailboxStatus } from '../../domain/support-mailbox.js';
import type { SupportMailboxRepository } from '../../domain/support-mailbox.repository.js';
import type { SupportMailboxDoc } from './support-mailbox.schema.js';

function toAggregate(doc: SupportMailboxDoc): SupportMailbox {
  if (!(MAILBOX_STATUSES as readonly string[]).includes(doc.status)) throw new Error(`The stored mailbox ${fromBinary(doc._id)} is corrupt: a status the model does not have`);
  return SupportMailbox.fromSnapshot({
    id: fromBinary(doc._id),
    version: doc.version,
    address: doc.address,
    aliases: [...doc.aliases],
    productId: doc.productId === null ? null : fromBinary(doc.productId),
    plusAddressing: doc.plusAddressing,
    mode: doc.mode === MailboxMode.READ_ONLY ? MailboxMode.READ_ONLY : MailboxMode.ACTIVE,
    status: doc.status as MailboxStatus,
    refreshToken: doc.refreshToken as SealedSecret | null,
    connectedAt: doc.connectedAt,
    disconnectedAt: doc.disconnectedAt,
    disconnectReason: doc.disconnectReason as DisconnectReason | null,
    createdAt: doc.createdAt,
  });
}

const ORDER = { createdAt: 1, _id: 1 } as const;

/** `SupportMailboxRepository` over `support_mailboxes`, writing the addresses of each mailbox in the global directory in the same unit of work. */
export class MongoSupportMailboxRepository implements SupportMailboxRepository {
  constructor(
    private readonly mailboxes: TenantScopedCollection<SupportMailboxDoc>,
    private readonly writer: AggregateWriter,
    private readonly directory: MailboxAddressDirectory,
  ) {}

  async findById(id: string): Promise<Option<SupportMailbox>> {
    const doc = await this.mailboxes.findOne({ _id: toBinary(id) });
    return doc === null ? None : Some(toAggregate(doc));
  }

  async findByProduct(productId: string): Promise<Option<SupportMailbox>> {
    const doc = await this.mailboxes.findOne({ productId: toBinary(productId), isDefault: false });
    return doc === null ? None : Some(toAggregate(doc));
  }

  async findDefault(): Promise<Option<SupportMailbox>> {
    const doc = await this.mailboxes.findOne({ isDefault: true });
    return doc === null ? None : Some(toAggregate(doc));
  }

  async list(): Promise<SupportMailbox[]> {
    return (await this.mailboxes.find({}, { sort: ORDER })).map(toAggregate);
  }

  async save(mailbox: SupportMailbox): Promise<Result<void, ConcurrencyError | MailboxAddressTakenError | MailboxAlreadyExistsError>> {
    const s = mailbox.toSnapshot();
    const document: Omit<SupportMailboxDoc, 'version' | 'tenantId'> = {
      _id: toBinary(s.id),
      address: s.address,
      aliases: [...s.aliases],
      productId: s.productId === null ? null : toBinary(s.productId),
      isDefault: s.productId === null,
      plusAddressing: s.plusAddressing,
      mode: s.mode,
      status: s.status,
      refreshToken: s.refreshToken,
      connectedAt: s.connectedAt,
      disconnectedAt: s.disconnectedAt,
      disconnectReason: s.disconnectReason,
      createdAt: s.createdAt,
    };
    try {
      return await this.writer.atomically(async (): Promise<Result<void, ConcurrencyError | MailboxAddressTakenError | MailboxAlreadyExistsError>> => {
        const saved = await this.writer.saveAggregate(this.mailboxes, mailbox, { aggregateType: 'SupportMailbox', document });
        if (saved.isErr()) return saved;
        if ((await this.directory.record(s.id, mailbox.addresses())) === 'ADDRESS_TAKEN') return Err(new MailboxAddressTakenError());
        return saved;
      });
    } catch (error) {
      // The store already aborted the transaction: only this repository knows what its unique indexes mean.
      if (isDuplicateKeyOn(error, 'tenantId', 'productId')) return Err(new MailboxAlreadyExistsError('PRODUCT'));
      if (isDuplicateKeyOn(error, 'tenantId', 'isDefault')) return Err(new MailboxAlreadyExistsError('DEFAULT'));
      throw error;
    }
  }
}
