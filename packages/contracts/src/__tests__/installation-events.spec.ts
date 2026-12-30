import { describe, expect, it } from 'vitest';
import {
  attachmentRetentionPreviewQuerySchema, attachmentRetentionPreviewSchema, attachmentRetentionSchema, configureAttachmentRetentionRequestSchema, configureIntegrationContentRequestSchema, installationEventSchemas, integrationContentSchema,
} from '../index.js';

describe('installationEventSchemas (outbox payload contracts, ADR-0021, ADR-0070 §5)', () => {
  it('declares exactly the events the installation context records', () => {
    expect(Object.keys(installationEventSchemas)).toEqual(['installation.integration-content-configured', 'installation.attachment-retention-configured', 'installation.mcp-clients-configured', 'installation.mcp-content-delegation-configured', 'installation.mcp-actions-delegation-configured', 'installation.mcp-reply-limit-configured', 'installation.mcp-action-limit-configured', 'installation.personal-access-tokens-configured', 'installation.slack-direct-messages-changed', 'installation.widget-appearance-configured', 'installation.brand-configured', 'installation.public-pages-configured']);
  });

  it('names the options of the brand that changed, never their values (ADR-0163 §4)', () => {
    const schema = installationEventSchemas['installation.brand-configured'];
    expect([schema.safeParse({ options: ['colors', 'radius', 'tasuCategory'] }).success, schema.safeParse({ options: [] }).success, schema.safeParse({ options: ['theme'] }).success]).toEqual([true, false, false]);
    expect(schema.safeParse({ options: ['radius'], radius: 4 }).success).toBe(false);
  });

  it('names the options of the public pages that changed, never a text (ADR-0163 §4)', () => {
    const schema = installationEventSchemas['installation.public-pages-configured'];
    expect([schema.safeParse({ options: ['theme', 'texts'] }).success, schema.safeParse({ options: [] }).success, schema.safeParse({ options: ['variant'] }).success]).toEqual([true, false, false]);
    expect(schema.safeParse({ options: ['texts'], texts: { es: { footer: 'Hola' } } }).success).toBe(false);
  });

  it('records whether the organization turned Slack direct messages on, and nothing else (ADR-0140 §5)', () => {
    const changed = installationEventSchemas['installation.slack-direct-messages-changed'];
    expect([changed.safeParse({ enabled: true }).success, changed.safeParse({ enabled: false }).success]).toEqual([true, true]);
    expect([changed.safeParse({}).success, changed.safeParse({ enabled: true, agentEmail: 'jane@example.test' }).success]).toEqual([false, false]);
  });

  it('accepts the new value of the setting', () => {
    expect(installationEventSchemas['installation.integration-content-configured'].safeParse({ enabled: true }).success).toBe(true);
    expect(installationEventSchemas['installation.integration-content-configured'].safeParse({ enabled: false }).success).toBe(true);
  });

  it.each([
    ['a value that is not a flag', { enabled: 'yes' }],
    ['no value', {}],
    ['anything else beside it', { enabled: true, text: 'Jane wrote' }],
  ])('refuses %s', (_, payload) => {
    expect(installationEventSchemas['installation.integration-content-configured'].safeParse(payload).success).toBe(false);
  });
});

describe('the integration content setting (ADR-0070)', () => {
  it('reads the value and when it last changed (null: never set, so off)', () => {
    expect(integrationContentSchema.safeParse({ contentInIntegrations: false, updatedAt: null }).success).toBe(true);
    expect(integrationContentSchema.safeParse({ contentInIntegrations: true, updatedAt: '2026-10-20T10:00:00.000Z' }).success).toBe(true);
  });

  it('takes a flag and nothing else to change it', () => {
    expect(configureIntegrationContentRequestSchema.safeParse({ contentInIntegrations: true }).success).toBe(true);
    expect(configureIntegrationContentRequestSchema.safeParse({ contentInIntegrations: 'true' }).success).toBe(false);
    expect(configureIntegrationContentRequestSchema.safeParse({ contentInIntegrations: true, productId: 'x' }).success).toBe(false);
  });
});

describe('the attachment retention event (ADR-0072 §9)', () => {
  const schema = installationEventSchemas['installation.attachment-retention-configured'];

  it('accepts the days, the mode and the count the administrator confirmed', () => {
    expect(schema.safeParse({ days: 90, startsFrom: 'TICKET_RESOLVED', confirmedCount: 0 }).success).toBe(true);
    expect(schema.safeParse({ days: 7, startsFrom: 'UPLOADED', confirmedCount: 1200 }).success).toBe(true);
  });

  it.each([
    ['an unknown mode', { days: 90, startsFrom: 'CLOSED', confirmedCount: 0 }],
    ['no confirmed count', { days: 90, startsFrom: 'UPLOADED' }],
    ['a negative count', { days: 90, startsFrom: 'UPLOADED', confirmedCount: -1 }],
    ['anything else beside it', { days: 90, startsFrom: 'UPLOADED', confirmedCount: 0, name: 'Jane' }],
  ])('refuses %s', (_, payload) => {
    expect(schema.safeParse(payload).success).toBe(false);
  });
});

describe('the attachment retention setting (ADR-0072 §5, §6, §10)', () => {
  it('reads the days, the mode and whether the organization saved it', () => {
    expect(attachmentRetentionSchema.safeParse({ days: 90, startsFrom: 'TICKET_RESOLVED', configured: false, configuredAt: null }).success).toBe(true);
    expect(attachmentRetentionSchema.safeParse({ days: 30, startsFrom: 'UPLOADED', configured: true, configuredAt: '2026-10-20T10:00:00.000Z' }).success).toBe(true);
  });

  it.each([6, 3651, 90.5])('takes days from 7 to 3650 only, never %s', (days) => {
    expect(configureAttachmentRetentionRequestSchema.safeParse({ days, startsFrom: 'UPLOADED', confirmedCount: 0 }).success).toBe(false);
    expect(attachmentRetentionPreviewQuerySchema.safeParse({ days: String(days), startsFrom: 'UPLOADED' }).success).toBe(false);
  });

  it('takes the confirmed count with the values, and nothing else', () => {
    expect(configureAttachmentRetentionRequestSchema.safeParse({ days: 7, startsFrom: 'UPLOADED', confirmedCount: 3 }).success).toBe(true);
    expect(configureAttachmentRetentionRequestSchema.safeParse({ days: 3650, startsFrom: 'TICKET_RESOLVED' }).success).toBe(false);
    expect(configureAttachmentRetentionRequestSchema.safeParse({ days: 30, startsFrom: 'UPLOADED', confirmedCount: 0, productId: 'x' }).success).toBe(false);
  });

  it('previews from the query string, and answers a count and bytes', () => {
    expect(attachmentRetentionPreviewQuerySchema.parse({ days: '30', startsFrom: 'UPLOADED' })).toEqual({ days: 30, startsFrom: 'UPLOADED' });
    expect(attachmentRetentionPreviewQuerySchema.safeParse({ days: '30' }).success).toBe(false);
    expect(attachmentRetentionPreviewSchema.safeParse({ count: 2, bytes: 2048 }).success).toBe(true);
  });
});

describe('the MCP clients event (ADR-0103 §6)', () => {
  const schema = installationEventSchemas['installation.mcp-clients-configured'];

  it('accepts the clients the organization enabled, none included', () => {
    expect(schema.safeParse({ clients: [{ client: 'slackbot' }] }).success).toBe(true);
    expect(schema.safeParse({ clients: [] }).success).toBe(true);
  });

  it('accepts each client with its content permissions (ADR-0104 §7), and an event of before them without any', () => {
    expect(schema.safeParse({ clients: [{ client: 'claude', conversation: true, internalNotes: false, escalationDialogue: false, ticketData: true }] }).success).toBe(true);
    expect(schema.safeParse({ clients: [{ client: 'claude' }] }).success).toBe(true);
    expect(schema.safeParse({ clients: [{ client: 'claude', attachments: true }] }).success).toBe(true);
  });

  it.each([
    ['an unknown client', { clients: [{ client: 'bard' }] }],
    ['the same client twice', { clients: [{ client: 'slackbot' }, { client: 'slackbot' }] }],
    ['no clients', {}],
    ['anything else beside a client', { clients: [{ client: 'slackbot', name: 'Jane' }] }],
    ['anything else beside the clients', { clients: [], text: 'Jane wrote' }],
  ])('refuses %s', (_, payload) => {
    expect(schema.safeParse(payload).success).toBe(false);
  });
});

describe('the MCP content delegation event (ADR-0104 §7)', () => {
  const schema = installationEventSchemas['installation.mcp-content-delegation-configured'];

  it('carries the flag as it is now, and nothing else', () => {
    expect(schema.safeParse({ productAdminsMayConfigure: true }).success).toBe(true);
    expect(schema.safeParse({ productAdminsMayConfigure: false }).success).toBe(true);
    expect(schema.safeParse({}).success).toBe(false);
    expect(schema.safeParse({ productAdminsMayConfigure: true, productId: 'x' }).success).toBe(false);
  });
});

describe('the widget appearance event (ADR-0107 §22)', () => {
  const schema = installationEventSchemas['installation.widget-appearance-configured'];

  it('carries no option: only that the organization changed it', () => {
    expect(schema.safeParse({}).success).toBe(true);
    expect(schema.safeParse({ colors: { light: { accent: '#0f766e' } } }).success).toBe(false);
  });
});

describe('the personal access tokens switch event (ADR-0131 §4)', () => {
  const schema = installationEventSchemas['installation.personal-access-tokens-configured'];

  it('carries the value as it is now, and nothing else', () => {
    expect(schema.safeParse({ enabled: true }).success).toBe(true);
    expect(schema.safeParse({ enabled: false }).success).toBe(true);
    expect(schema.safeParse({}).success).toBe(false);
    expect(schema.safeParse({ enabled: true, token: 'x' }).success).toBe(false);
  });
});
