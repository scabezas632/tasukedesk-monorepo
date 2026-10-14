import { Schema } from 'mongoose';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { SlackChannelBindings } from '../../application/ports/slack-channels.js';
import type { SlackChannelBinding, SlackChannelKey } from '../../domain/slack-channel-binding.js';

export const SLACK_CHANNEL_BINDINGS_COLLECTION = 'slack_channel_bindings';

/** The channel chosen for a product, a team or the triage queue of an organization (docs/06). Slack ids and the channel's name: no personal data. */
export interface SlackChannelBindingDoc {
  tenantId: Binary;
  key: string;
  channelId: string;
  channelName: string;
  external: boolean;
  updatedAt: Date;
}

export const SlackChannelBindingSchema = new Schema<SlackChannelBindingDoc>(
  {
    tenantId: { type: Schema.Types.UUID, required: true },
    key: { type: String, required: true },
    channelId: { type: String, required: true },
    channelName: { type: String, required: true },
    external: { type: Boolean, required: true },
    updatedAt: { type: Date, required: true },
  },
  { collection: SLACK_CHANNEL_BINDINGS_COLLECTION, versionKey: false, timestamps: false },
);
// One channel per key and organization: two choices at once leave the last one.
SlackChannelBindingSchema.index({ tenantId: 1, key: 1 }, { unique: true });
// ADR-0056 §3: which teams a channel a message came from was chosen for.
SlackChannelBindingSchema.index({ tenantId: 1, channelId: 1 });

/** `SlackChannelBindings` behind the tenant chokepoint: an upsert per key, the last choice wins. Outside any unit of work: a choice is a setting, not an aggregate. */
export class MongoSlackChannelBindings implements SlackChannelBindings {
  constructor(private readonly bindings: TenantScopedCollection<SlackChannelBindingDoc>) {}

  async find(key: SlackChannelKey): Promise<SlackChannelBinding | undefined> {
    const doc = await this.bindings.findOne({ key });
    return doc === null ? undefined : { key, channelId: doc.channelId, channelName: doc.channelName, external: doc.external, updatedAt: doc.updatedAt };
  }

  async teamsAt(channelId: string): Promise<readonly string[]> {
    const docs = await this.bindings.find({ channelId, key: { $regex: '^TEAM:' } });
    return docs.map((doc) => doc.key.slice('TEAM:'.length));
  }

  async put(binding: SlackChannelBinding): Promise<void> {
    await this.bindings.updateOne({ key: binding.key }, { $set: { channelId: binding.channelId, channelName: binding.channelName, external: binding.external, updatedAt: binding.updatedAt } }, { upsert: true });
  }

  async remove(key: SlackChannelKey): Promise<void> {
    await this.bindings.deleteOne({ key });
  }
}
