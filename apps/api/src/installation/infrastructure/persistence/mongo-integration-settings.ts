import { Schema } from 'mongoose';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { MCP_CLIENT_IDS } from '../../application/mcp-client.js';
import type { McpClientEntry, McpClientId } from '../../application/mcp-client.js';
import type { IntegrationContentSetting, IntegrationSettings, McpClientsSetting } from '../../application/ports/integration-settings.js';

export const INTEGRATION_SETTINGS_COLLECTION = 'integration_settings';

/** ADR-0103 §6: a setting added after ADR-0070 is a subdocument of its own, with its own instant and author. */
interface SettingSubdoc<T> {
  value: T;
  updatedAt: Date;
  updatedBy: Binary;
}

/**
 * ADR-0070 §8: the integration settings of an organization, one document per organization. A collection of its own, so no existing document changes shape
 * (`installation_settings` keeps the first steps). Flags, ids and instants only. `contentInIntegrations` and the document's `updatedAt`/`updatedBy` are
 * ADR-0070's and are absent from a document that only ever held a later setting (ADR-0103 §6): the reader takes that as the message content off.
 */
export interface IntegrationSettingDoc {
  tenantId: Binary;
  contentInIntegrations?: boolean;
  updatedAt?: Date;
  updatedBy?: Binary;
  mcpClients?: SettingSubdoc<{ client: string }[]>;
}

const McpClientEntrySchema = new Schema<{ client: string }>({ client: { type: String, required: true, enum: [...MCP_CLIENT_IDS] } }, { _id: false });

export const IntegrationSettingSchema = new Schema<IntegrationSettingDoc>(
  {
    tenantId: { type: Schema.Types.UUID, required: true },
    contentInIntegrations: { type: Boolean },
    updatedAt: { type: Date },
    updatedBy: { type: Schema.Types.UUID },
    mcpClients: {
      type: new Schema<SettingSubdoc<{ client: string }[]>>(
        { value: { type: [McpClientEntrySchema], required: true }, updatedAt: { type: Date, required: true }, updatedBy: { type: Schema.Types.UUID, required: true } },
        { _id: false },
      ),
    },
  },
  { collection: INTEGRATION_SETTINGS_COLLECTION, versionKey: false, timestamps: false },
);
// One per organization: two changes at once leave one document.
IntegrationSettingSchema.index({ tenantId: 1 }, { unique: true });

const isMcpClientId = (value: string): value is McpClientId => (MCP_CLIENT_IDS as readonly string[]).includes(value);

/**
 * `IntegrationSettings` behind the tenant chokepoint: an upsert of the organization's one document, the last change winning. Each setting is written with a
 * `$set` of its own fields only, so changing one never touches another (nor the instant and author of another).
 */
export class MongoIntegrationSettings implements IntegrationSettings {
  constructor(private readonly settings: TenantScopedCollection<IntegrationSettingDoc>) {}

  async contentInIntegrations(): Promise<IntegrationContentSetting | undefined> {
    const doc = await this.settings.findOne({});
    if (doc === null || typeof doc.contentInIntegrations !== 'boolean' || doc.updatedAt === undefined || doc.updatedBy === undefined) return undefined;
    return { enabled: doc.contentInIntegrations, updatedAt: doc.updatedAt, updatedBy: fromBinary(doc.updatedBy) };
  }

  async configureContentInIntegrations(enabled: boolean, at: Date, agentId: string): Promise<void> {
    await this.settings.updateOne({}, { $set: { contentInIntegrations: enabled, updatedAt: at, updatedBy: toBinary(agentId) } }, { upsert: true });
  }

  async mcpClients(): Promise<McpClientsSetting | undefined> {
    const setting = (await this.settings.findOne({}))?.mcpClients;
    if (setting === undefined) return undefined;
    // A client this build does not know (written by a newer one) is not enabled here.
    const clients: McpClientEntry[] = setting.value.flatMap((entry) => (isMcpClientId(entry.client) ? [{ client: entry.client }] : []));
    return { clients, updatedAt: setting.updatedAt, updatedBy: fromBinary(setting.updatedBy) };
  }

  /**
   * The list this build knows replaces its own entries; an entry of a client this build does not know (written by a newer build, before a rollback) is kept as
   * it was, so a save here never erases what the newer build enabled (it stays off and invisible for this build). Read, then written: a change made in between
   * by another save is lost to this one, the same last-change-wins as two saves of one build.
   */
  async configureMcpClients(clients: readonly McpClientEntry[], at: Date, agentId: string): Promise<void> {
    const stored = (await this.settings.findOne({}))?.mcpClients?.value ?? [];
    const entriesOfUnknownClients = stored.filter((entry) => !isMcpClientId(entry.client)).map((entry) => ({ client: entry.client }));
    const value = [...clients.map((entry) => ({ client: entry.client })), ...entriesOfUnknownClients];
    await this.settings.updateOne({}, { $set: { mcpClients: { value, updatedAt: at, updatedBy: toBinary(agentId) } } }, { upsert: true });
  }
}
