import { Schema } from 'mongoose';
import type { Connection, Model } from 'mongoose';
import type { SealedSecret } from '../../../shared/kernel/sealed-secret.js';
import type { StoredGmailClient, StoredGmailClientStore } from '../gmail/installation-gmail-client.js';

/** In the directory database (ADR-0030 §3): the installation's own Gmail OAuth client (ADR-0052 §5), one document. Not data of a tenant: the client serves the installation. */
export const INSTALLATION_GMAIL_CLIENT_COLLECTION = 'installation_gmail_client';
/** The one document of the collection. */
export const INSTALLATION_GMAIL_CLIENT_ID = 'gmail-oauth-client';
const ID = INSTALLATION_GMAIL_CLIENT_ID;

export interface InstallationGmailClientDoc {
  _id: string;
  clientId: string;
  /** Sealed (`INSTALLATION_GMAIL_CLIENT_CONTEXT`): never the plaintext. */
  clientSecret: string;
  updatedAt: Date;
}

const InstallationGmailClientSchema = new Schema<InstallationGmailClientDoc>(
  {
    _id: { type: String, required: true },
    clientId: { type: String, required: true },
    clientSecret: { type: String, required: true },
    updatedAt: { type: Date, required: true },
  },
  { collection: INSTALLATION_GMAIL_CLIENT_COLLECTION, versionKey: false, timestamps: false },
);

export const installationGmailClientModelOf = (directory: Connection): Model<InstallationGmailClientDoc> =>
  (directory.models['InstallationGmailClient'] as Model<InstallationGmailClientDoc> | undefined) ?? directory.model<InstallationGmailClientDoc>('InstallationGmailClient', InstallationGmailClientSchema);

/** `StoredGmailClientStore` over the directory database: read and replaced whole, outside any unit of work. */
export class MongoInstallationGmailClientStore implements StoredGmailClientStore {
  constructor(private readonly clients: Model<InstallationGmailClientDoc>) {}

  async get(): Promise<StoredGmailClient | undefined> {
    const doc = await this.clients.findById(ID).session(null).lean().exec();
    return doc === null ? undefined : { clientId: doc.clientId, clientSecret: doc.clientSecret as SealedSecret, updatedAt: doc.updatedAt };
  }

  async put(client: StoredGmailClient): Promise<void> {
    await this.clients.replaceOne({ _id: ID }, { clientId: client.clientId, clientSecret: client.clientSecret, updatedAt: client.updatedAt }, { upsert: true }).session(null).exec();
  }
}
