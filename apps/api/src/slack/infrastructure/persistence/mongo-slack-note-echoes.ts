import { Schema } from 'mongoose';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { SlackNoteEchoes } from '../../application/ports/slack-threads.js';

export const SLACK_NOTE_ECHOES_COLLECTION = 'slack_note_echoes';
/** A day: the mirror of a note is posted within seconds of it; the mark is only kept for that. */
export const SLACK_NOTE_ECHO_RETENTION_SECONDS = 86_400;

/** A note written in a Slack thread, and the channel it came from. Ids only. */
export interface SlackNoteEchoDoc {
  tenantId: Binary;
  messageId: Binary;
  channelId: string;
  rememberedAt: Date;
}

export const SlackNoteEchoSchema = new Schema<SlackNoteEchoDoc>(
  {
    tenantId: { type: Schema.Types.UUID, required: true },
    messageId: { type: Schema.Types.UUID, required: true },
    channelId: { type: String, required: true },
    rememberedAt: { type: Date, required: true },
  },
  { collection: SLACK_NOTE_ECHOES_COLLECTION, versionKey: false, timestamps: false },
);
SlackNoteEchoSchema.index({ tenantId: 1, messageId: 1, channelId: 1 }, { unique: true });
SlackNoteEchoSchema.index({ rememberedAt: 1 }, { expireAfterSeconds: SLACK_NOTE_ECHO_RETENTION_SECONDS });

/** `SlackNoteEchoes` behind the tenant chokepoint: an upsert that only inserts. */
export class MongoSlackNoteEchoes implements SlackNoteEchoes {
  constructor(private readonly echoes: TenantScopedCollection<SlackNoteEchoDoc>) {}

  async remember(messageId: string, channelId: string, now: Date): Promise<void> {
    await this.echoes.updateOne({ messageId: toBinary(messageId), channelId }, { $setOnInsert: { rememberedAt: now } }, { upsert: true });
  }

  async cameFrom(messageId: string, channelId: string): Promise<boolean> {
    return (await this.echoes.findOne({ messageId: toBinary(messageId), channelId })) !== null;
  }
}
