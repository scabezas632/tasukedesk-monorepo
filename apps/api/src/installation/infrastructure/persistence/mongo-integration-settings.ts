import { Schema } from 'mongoose';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { MCP_CLIENT_IDS } from '../../application/mcp-client.js';
import type { McpClientEntry, McpClientId } from '../../application/mcp-client.js';
import type { IntegrationContentSetting, IntegrationSettings, McpActionLimitSetting, McpActionLimitSettings, McpActionsDelegationSetting, McpClientsSetting, McpContentDelegationSetting, McpReplyLimitSetting, PersonalAccessTokensSetting, SlackDirectMessagesSetting } from '../../application/ports/integration-settings.js';
import { mcpActionsOf } from '../../../shared/kernel/mcp-actions.js';
import { mcpContentOf } from '../../../shared/kernel/mcp-content.js';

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
  mcpClients?: SettingSubdoc<McpClientEntryDoc[]>;
  /** ADR-0104 §7: whether a PRODUCT_ADMIN may turn the MCP content of their products on and off; absent: off. */
  mcpContentByProductAdmins?: SettingSubdoc<boolean>;
  /** ADR-0153 §5: whether a PRODUCT_ADMIN may turn the MCP actions of their products on and off; absent: off. */
  mcpActionsByProductAdmins?: SettingSubdoc<boolean>;
  /** ADR-0153 §7: the maximum of replies per agent per hour MCP clients may send; absent: the default (20). */
  mcpReplyLimitPerHour?: SettingSubdoc<number>;
  /** ADR-0156 §10: the maximum of modifications per agent per hour MCP clients may make; absent: the default (60). */
  mcpActionLimitPerHour?: SettingSubdoc<number>;
  /** ADR-0131 §4: whether the organization lets its agents create personal access tokens; absent: off. */
  personalAccessTokens?: SettingSubdoc<boolean>;
  /** ADR-0140 §5: whether the organization turned on the direct messages of Slack; absent: off. */
  slackDirectMessages?: SettingSubdoc<boolean>;
}

/**
 * One enabled client, with its four content permissions (ADR-0104 §7). An entry stored before ADR-0104 is `{ client }` alone and is read as every kind off,
 * without a migration; this build writes the four flags.
 */
export interface McpClientEntryDoc {
  client: string;
  conversation?: boolean;
  internalNotes?: boolean;
  escalationDialogue?: boolean;
  ticketData?: boolean;
  /** ADR-0157 §1: whether the client may receive the attachments of the messages it may read; absent: off (an entry of before ADR-0157 reads the same, no migration). */
  attachments?: boolean;
  /** ADR-0153 §5: whether the client may reply to tickets as the agent; absent: off (an entry of before ADR-0153 reads the same, no migration). */
  reply?: boolean;
  /** ADR-0156 §8: whether the client may edit tickets, add internal notes, escalate them and create their Linear issue as the agent; absent: off (an entry of before ADR-0156 reads the same, no migration). */
  editTicket?: boolean;
  internalNote?: boolean;
  escalate?: boolean;
  linearIssue?: boolean;
}

const McpClientEntrySchema = new Schema<McpClientEntryDoc>(
  {
    client: { type: String, required: true, enum: [...MCP_CLIENT_IDS] },
    conversation: { type: Boolean, required: false },
    internalNotes: { type: Boolean, required: false },
    escalationDialogue: { type: Boolean, required: false },
    ticketData: { type: Boolean, required: false },
    attachments: { type: Boolean, required: false },
    reply: { type: Boolean, required: false },
    editTicket: { type: Boolean, required: false },
    internalNote: { type: Boolean, required: false },
    escalate: { type: Boolean, required: false },
    linearIssue: { type: Boolean, required: false },
  },
  { _id: false },
);

export const IntegrationSettingSchema = new Schema<IntegrationSettingDoc>(
  {
    tenantId: { type: Schema.Types.UUID, required: true },
    contentInIntegrations: { type: Boolean },
    updatedAt: { type: Date },
    updatedBy: { type: Schema.Types.UUID },
    mcpClients: {
      type: new Schema<SettingSubdoc<McpClientEntryDoc[]>>(
        { value: { type: [McpClientEntrySchema], required: true }, updatedAt: { type: Date, required: true }, updatedBy: { type: Schema.Types.UUID, required: true } },
        { _id: false },
      ),
    },
    mcpContentByProductAdmins: {
      type: new Schema<SettingSubdoc<boolean>>(
        { value: { type: Boolean, required: true }, updatedAt: { type: Date, required: true }, updatedBy: { type: Schema.Types.UUID, required: true } },
        { _id: false },
      ),
    },
    mcpActionsByProductAdmins: {
      type: new Schema<SettingSubdoc<boolean>>(
        { value: { type: Boolean, required: true }, updatedAt: { type: Date, required: true }, updatedBy: { type: Schema.Types.UUID, required: true } },
        { _id: false },
      ),
    },
    mcpActionLimitPerHour: {
      type: new Schema<SettingSubdoc<number>>(
        { value: { type: Number, required: true }, updatedAt: { type: Date, required: true }, updatedBy: { type: Schema.Types.UUID, required: true } },
        { _id: false },
      ),
    },
    mcpReplyLimitPerHour: {
      type: new Schema<SettingSubdoc<number>>(
        { value: { type: Number, required: true }, updatedAt: { type: Date, required: true }, updatedBy: { type: Schema.Types.UUID, required: true } },
        { _id: false },
      ),
    },
    personalAccessTokens: {
      type: new Schema<SettingSubdoc<boolean>>(
        { value: { type: Boolean, required: true }, updatedAt: { type: Date, required: true }, updatedBy: { type: Schema.Types.UUID, required: true } },
        { _id: false },
      ),
    },
    slackDirectMessages: {
      type: new Schema<SettingSubdoc<boolean>>(
        { value: { type: Boolean, required: true }, updatedAt: { type: Date, required: true }, updatedBy: { type: Schema.Types.UUID, required: true } },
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
export class MongoIntegrationSettings implements IntegrationSettings, McpActionLimitSettings {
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
    const clients: McpClientEntry[] = setting.value.flatMap((entry) => (isMcpClientId(entry.client) ? [{ client: entry.client, ...mcpContentOf(entry), ...mcpActionsOf(entry) }] : []));
    return { clients, updatedAt: setting.updatedAt, updatedBy: fromBinary(setting.updatedBy) };
  }

  /**
   * The list this build knows replaces its own entries, each with its four flags written; an entry of a client this build does not know (written by a newer
   * build, before a rollback) is kept as it was, with its flags, so a save here never erases what the newer build enabled (it stays off and invisible for this build). Read, then written: a change made in between
   * by another save is lost to this one, the same last-change-wins as two saves of one build.
   */
  async configureMcpClients(clients: readonly McpClientEntry[], at: Date, agentId: string): Promise<void> {
    const stored = (await this.settings.findOne({}))?.mcpClients?.value ?? [];
    const entriesOfUnknownClients = stored.filter((entry) => !isMcpClientId(entry.client)).map((entry): McpClientEntryDoc => ({ ...entry }));
    const value: McpClientEntryDoc[] = [
      ...clients.map((entry) => ({ client: entry.client, conversation: entry.conversation, internalNotes: entry.internalNotes, escalationDialogue: entry.escalationDialogue, ticketData: entry.ticketData, attachments: entry.attachments, ...mcpActionsOf(entry) })),
      ...entriesOfUnknownClients,
    ];
    await this.settings.updateOne({}, { $set: { mcpClients: { value, updatedAt: at, updatedBy: toBinary(agentId) } } }, { upsert: true });
  }

  async mcpContentDelegation(): Promise<McpContentDelegationSetting | undefined> {
    const setting = (await this.settings.findOne({}))?.mcpContentByProductAdmins;
    return setting === undefined ? undefined : { value: setting.value, updatedAt: setting.updatedAt, updatedBy: fromBinary(setting.updatedBy) };
  }

  async configureMcpContentDelegation(value: boolean, at: Date, agentId: string): Promise<void> {
    await this.settings.updateOne({}, { $set: { mcpContentByProductAdmins: { value, updatedAt: at, updatedBy: toBinary(agentId) } } }, { upsert: true });
  }

  async mcpActionsDelegation(): Promise<McpActionsDelegationSetting | undefined> {
    const setting = (await this.settings.findOne({}))?.mcpActionsByProductAdmins;
    return setting === undefined ? undefined : { value: setting.value, updatedAt: setting.updatedAt, updatedBy: fromBinary(setting.updatedBy) };
  }

  async configureMcpActionsDelegation(value: boolean, at: Date, agentId: string): Promise<void> {
    await this.settings.updateOne({}, { $set: { mcpActionsByProductAdmins: { value, updatedAt: at, updatedBy: toBinary(agentId) } } }, { upsert: true });
  }

  async mcpReplyLimit(): Promise<McpReplyLimitSetting | undefined> {
    const setting = (await this.settings.findOne({}))?.mcpReplyLimitPerHour;
    return setting === undefined ? undefined : { value: setting.value, updatedAt: setting.updatedAt, updatedBy: fromBinary(setting.updatedBy) };
  }

  async configureMcpReplyLimit(value: number, at: Date, agentId: string): Promise<void> {
    await this.settings.updateOne({}, { $set: { mcpReplyLimitPerHour: { value, updatedAt: at, updatedBy: toBinary(agentId) } } }, { upsert: true });
  }

  async mcpActionLimit(): Promise<McpActionLimitSetting | undefined> {
    const setting = (await this.settings.findOne({}))?.mcpActionLimitPerHour;
    return setting === undefined ? undefined : { value: setting.value, updatedAt: setting.updatedAt, updatedBy: fromBinary(setting.updatedBy) };
  }

  async configureMcpActionLimit(value: number, at: Date, agentId: string): Promise<void> {
    await this.settings.updateOne({}, { $set: { mcpActionLimitPerHour: { value, updatedAt: at, updatedBy: toBinary(agentId) } } }, { upsert: true });
  }

  async personalAccessTokens(): Promise<PersonalAccessTokensSetting | undefined> {
    const setting = (await this.settings.findOne({}))?.personalAccessTokens;
    return setting === undefined ? undefined : { enabled: setting.value, updatedAt: setting.updatedAt, updatedBy: fromBinary(setting.updatedBy) };
  }

  async configurePersonalAccessTokens(enabled: boolean, at: Date, agentId: string): Promise<void> {
    await this.settings.updateOne({}, { $set: { personalAccessTokens: { value: enabled, updatedAt: at, updatedBy: toBinary(agentId) } } }, { upsert: true });
  }

  async slackDirectMessages(): Promise<SlackDirectMessagesSetting | undefined> {
    const setting = (await this.settings.findOne({}))?.slackDirectMessages;
    return setting === undefined ? undefined : { enabled: setting.value, updatedAt: setting.updatedAt, updatedBy: fromBinary(setting.updatedBy) };
  }

  async configureSlackDirectMessages(enabled: boolean, at: Date, agentId: string): Promise<void> {
    await this.settings.updateOne({}, { $set: { slackDirectMessages: { value: enabled, updatedAt: at, updatedBy: toBinary(agentId) } } }, { upsert: true });
  }
}
