import { Schema } from 'mongoose';
import type { Connection, Model } from 'mongoose';
import { isDuplicateKeyOn } from '../../../shared/infrastructure/persistence/mongo-errors.js';
import { toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { TenantContext } from '../../../shared/infrastructure/tenancy/tenant-context.js';
import type { MailboxAddressDirectory, MailboxAddressRecording } from '../../application/ports/mailbox-address.directory.js';

/** In the global directory (ADR-0030 §3): every address of every support mailbox of the installation, unique, keyed by the address itself. */
export const MAILBOX_ADDRESSES_COLLECTION = 'mailbox_addresses';

export interface MailboxAddressDoc {
  _id: string;
  tenantId: Binary;
  mailboxId: Binary;
}

const MailboxAddressSchema = new Schema<MailboxAddressDoc>(
  {
    _id: { type: String, required: true },
    tenantId: { type: Schema.Types.UUID, required: true },
    mailboxId: { type: Schema.Types.UUID, required: true },
  },
  { collection: MAILBOX_ADDRESSES_COLLECTION, versionKey: false, timestamps: false },
);
// The addresses of a mailbox are replaced by mailbox.
MailboxAddressSchema.index({ mailboxId: 1 });

export const mailboxAddressModelOf = (directory: Connection): Model<MailboxAddressDoc> =>
  (directory.models['DirectoryMailboxAddress'] as Model<MailboxAddressDoc> | undefined) ?? directory.model<MailboxAddressDoc>('DirectoryMailboxAddress', MailboxAddressSchema);

/**
 * `MailboxAddressDirectory` over the directory database. The owner of every address is checked before any write, so a refusal writes nothing even outside a
 * unit of work; an address a concurrent writer took between that check and the insert is refused by the unique `_id` (the caller's unit of work rolls back).
 * The writes join the unit of work in progress (the mailbox's own save), on the same client.
 */
export class MongoMailboxAddressDirectory implements MailboxAddressDirectory {
  constructor(
    private readonly addresses: Model<MailboxAddressDoc>,
    private readonly tenants: Pick<TenantContext, 'current'>,
  ) {}

  async record(mailboxId: string, addresses: readonly string[]): Promise<MailboxAddressRecording> {
    const owner = toBinary(mailboxId);
    const taken = await this.addresses.exists({ _id: { $in: [...addresses] }, mailboxId: { $ne: owner } }).exec();
    if (taken !== null) return 'ADDRESS_TAKEN';
    await this.addresses.deleteMany({ mailboxId: owner, _id: { $nin: [...addresses] } }).exec();
    const tenantId = toBinary(this.tenants.current());
    try {
      for (const address of addresses) await this.addresses.updateOne({ _id: address, mailboxId: owner }, { $set: { tenantId } }, { upsert: true }).exec();
    } catch (error) {
      if (isDuplicateKeyOn(error, '_id')) return 'ADDRESS_TAKEN';
      throw error;
    }
    return 'RECORDED';
  }

  async isMailboxAddress(address: string): Promise<boolean> {
    return (await this.addresses.exists({ _id: address }).session(null).exec()) !== null;
  }
}
