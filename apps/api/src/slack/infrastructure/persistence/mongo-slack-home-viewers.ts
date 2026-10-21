import { Schema } from 'mongoose';
import { isDuplicateKey } from '../../../shared/infrastructure/persistence/mongo-errors.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { SLACK_HOME_VIEW_RETENTION_MS } from '../../application/ports/slack-home.js';
import type { SlackHomeViewers } from '../../application/ports/slack-home.js';

export const SLACK_HOME_VIEWS_COLLECTION = 'slack_home_views';

/** ADR-0074 §5, §6: a Slack user who opened the Home, the agent they mapped to and when. Ids and an instant, never anything of the view. */
export interface SlackHomeViewDoc {
  tenantId: Binary;
  slackUserId: string;
  agentId: Binary;
  lastOpenedAt: Date;
}

export const SlackHomeViewSchema = new Schema<SlackHomeViewDoc>(
  {
    tenantId: { type: Schema.Types.UUID, required: true },
    slackUserId: { type: String, required: true },
    agentId: { type: Schema.Types.UUID, required: true },
    lastOpenedAt: { type: Date, required: true },
  },
  { collection: SLACK_HOME_VIEWS_COLLECTION, versionKey: false, timestamps: false },
);
SlackHomeViewSchema.index({ tenantId: 1, slackUserId: 1 }, { unique: true });
// The refresher's question: the Slack users of these agents who opened the Home lately.
SlackHomeViewSchema.index({ tenantId: 1, agentId: 1, lastOpenedAt: 1 });
SlackHomeViewSchema.index({ lastOpenedAt: 1 }, { expireAfterSeconds: SLACK_HOME_VIEW_RETENTION_MS / 1000 });

/** `SlackHomeViewers` behind the tenant chokepoint: one document per Slack user, upserted on each opening. */
export class MongoSlackHomeViewers implements SlackHomeViewers {
  constructor(private readonly views: TenantScopedCollection<SlackHomeViewDoc>) {}

  async opened(slackUserId: string, agentId: string, at: Date): Promise<void> {
    // Only a later opening moves the entry (and the agent it maps to): two openings handled out of order never set it back.
    const later = { slackUserId, lastOpenedAt: { $lte: at } };
    const moveOn = { $set: { agentId: toBinary(agentId), lastOpenedAt: at } };
    if ((await this.views.updateOne(later, moveOn)).matchedCount > 0) return;
    try {
      await this.views.updateOne({ slackUserId }, { $setOnInsert: { agentId: toBinary(agentId), lastOpenedAt: at } }, { upsert: true });
    } catch (error) {
      // Two first openings at once: the other one inserted it; the conditional move settles which instant stays.
      if (!isDuplicateKey(error)) throw error;
      await this.views.updateOne(later, moveOn);
    }
  }

  async forget(slackUserId: string): Promise<void> {
    await this.views.deleteOne({ slackUserId });
  }

  async slackUsersOf(agentIds: readonly string[], since: Date): Promise<string[]> {
    if (agentIds.length === 0) return [];
    const docs = await this.views.find({ agentId: { $in: agentIds.map(toBinary) }, lastOpenedAt: { $gte: since } }, { projection: { slackUserId: 1 } });
    return docs.map((doc) => doc.slackUserId);
  }
}
