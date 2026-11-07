import { Schema } from 'mongoose';
import type { Connection, Model } from 'mongoose';
import type { SealedSecret } from '../../../shared/kernel/sealed-secret.js';
import type { StoredSlackApp, StoredSlackAppStore, StoredSlackAppTokens } from '../installation-slack-app.js';

/** In the directory database (ADR-0030 §3): the installation's own Slack app (ADR-0054 §3), one document. Not data of a tenant: the app serves the installation. */
export const INSTALLATION_SLACK_APP_COLLECTION = 'installation_slack_app';
const ID = 'slack-app';

export interface InstallationSlackAppDoc {
  _id: string;
  /** Sealed (`SLACK_BOT_TOKEN_CONTEXT`): never the plaintext. */
  botToken: string;
  /** Sealed (`SLACK_APP_TOKEN_CONTEXT`): never the plaintext. */
  appToken: string;
  teamId: string;
  teamName: string;
  botUserId: string;
  connectedAt: Date;
  /** Sealed (`SLACK_SIGNING_SECRET_CONTEXT`), ADR-0077 §5; absent until pasted (an additive field: no migration). */
  signingSecret?: string;
}

const InstallationSlackAppSchema = new Schema<InstallationSlackAppDoc>(
  {
    _id: { type: String, required: true },
    botToken: { type: String, required: true },
    appToken: { type: String, required: true },
    teamId: { type: String, required: true },
    teamName: { type: String, default: '' },
    botUserId: { type: String, required: true },
    connectedAt: { type: Date, required: true },
    signingSecret: { type: String, required: false },
  },
  { collection: INSTALLATION_SLACK_APP_COLLECTION, versionKey: false, timestamps: false },
);

export const installationSlackAppModelOf = (directory: Connection): Model<InstallationSlackAppDoc> =>
  (directory.models['InstallationSlackApp'] as Model<InstallationSlackAppDoc> | undefined) ?? directory.model<InstallationSlackAppDoc>('InstallationSlackApp', InstallationSlackAppSchema);

const appOf = (doc: InstallationSlackAppDoc): StoredSlackApp => ({
  botToken: doc.botToken as SealedSecret,
  appToken: doc.appToken as SealedSecret,
  workspace: { teamId: doc.teamId, teamName: doc.teamName, botUserId: doc.botUserId },
  connectedAt: doc.connectedAt,
  ...(doc.signingSecret === undefined || doc.signingSecret === null ? {} : { signingSecret: doc.signingSecret as SealedSecret }),
});

/**
 * `StoredSlackAppStore` over the directory database, outside any unit of work. Each write is one atomic update of its own fields (ADR-0077 §5): a token save
 * never rewrites the signing secret and a signing secret save never rewrites the tokens, so two replicas saving at once never undo each other.
 */
export class MongoInstallationSlackAppStore implements StoredSlackAppStore {
  constructor(private readonly apps: Model<InstallationSlackAppDoc>) {}

  async get(): Promise<StoredSlackApp | undefined> {
    const doc = await this.apps.findById(ID).session(null).lean().exec();
    return doc === null ? undefined : appOf(doc);
  }

  async putTokens(app: StoredSlackAppTokens): Promise<StoredSlackApp> {
    const { teamId, teamName, botUserId } = app.workspace;
    // An update pipeline, so the stored workspace decides in the same write whether the signing secret stays. Values are `$literal`: never read as paths.
    const literal = (value: string | Date) => ({ $literal: value });
    const doc = await this.apps
      .findOneAndUpdate(
        { _id: ID },
        [
          {
            $set: {
              botToken: literal(app.botToken),
              appToken: literal(app.appToken),
              teamId: literal(teamId),
              teamName: literal(teamName),
              botUserId: literal(botUserId),
              connectedAt: literal(app.connectedAt),
              signingSecret: { $cond: [{ $eq: ['$teamId', literal(teamId)] }, '$signingSecret', '$$REMOVE'] },
            },
          },
        ],
        { upsert: true, returnDocument: 'after', updatePipeline: true },
      )
      .session(null)
      .lean()
      .exec();
    if (doc === null) throw new Error('The Slack app was not stored');
    return appOf(doc);
  }

  async putSigningSecret(signingSecret: SealedSecret): Promise<StoredSlackApp | undefined> {
    const doc = await this.apps.findOneAndUpdate({ _id: ID }, { $set: { signingSecret } }, { returnDocument: 'after' }).session(null).lean().exec();
    return doc === null ? undefined : appOf(doc);
  }

  async delete(): Promise<void> {
    await this.apps.deleteOne({ _id: ID }).session(null).exec();
  }
}
