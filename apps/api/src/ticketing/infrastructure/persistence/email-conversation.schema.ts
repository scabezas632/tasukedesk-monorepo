import { Schema } from 'mongoose';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';

export const EMAIL_CONVERSATIONS_COLLECTION = 'email_conversations';

/** The e-mail side of a ticket (ADR-0048 §4, §8), keyed by the ticket's id. The participants are addresses of people: under `pii`, for the anonymizer. */
export interface EmailConversationDoc {
  _id: Binary;
  version: number;
  tenantId: Binary;
  senderAuthenticated: boolean;
  threads: Array<{ mailboxId: Binary; threadId: string }>;
  /** `awaitingFirstReply` (ADR-0141 §5) is absent in a document stored before it: it reads as empty, with no migration. */
  pii: { participants: string[]; awaitingFirstReply?: string[] };
}

export const EmailConversationSchema = new Schema<EmailConversationDoc>(
  {
    _id: { type: Schema.Types.UUID, required: true },
    version: { type: Number, required: true },
    tenantId: { type: Schema.Types.UUID, required: true },
    senderAuthenticated: { type: Boolean, required: true },
    threads: { type: [new Schema({ mailboxId: { type: Schema.Types.UUID, required: true }, threadId: { type: String, required: true } }, { _id: false })], default: [] },
    pii: { type: new Schema({ participants: { type: [String], default: [] }, awaitingFirstReply: { type: [String], default: [] } }, { _id: false }), required: true },
  },
  { collection: EMAIL_CONVERSATIONS_COLLECTION, versionKey: false, timestamps: false },
);
// Who else has a thread of a mailbox, asked before the mail of an erased ticket is moved to the trash (ADR-0191 §7).
EmailConversationSchema.index({ tenantId: 1, 'threads.mailboxId': 1, 'threads.threadId': 1 });
