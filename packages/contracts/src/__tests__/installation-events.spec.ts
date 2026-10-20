import { describe, expect, it } from 'vitest';
import { installationEventSchemas, integrationContentSchema, configureIntegrationContentRequestSchema } from '../index.js';

describe('installationEventSchemas (outbox payload contracts, ADR-0021, ADR-0070 §5)', () => {
  it('declares exactly the events the installation context records', () => {
    expect(Object.keys(installationEventSchemas)).toEqual(['installation.integration-content-configured']);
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
