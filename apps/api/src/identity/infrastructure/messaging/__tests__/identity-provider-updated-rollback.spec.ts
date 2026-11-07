import { identityEventSchemas } from '@tasuke/contracts';
import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { eventOf } from '../../../../shared/kernel/event-factory.js';
import { EventSchemaRegistry, InvalidEventPayloadError } from '../../../../shared/infrastructure/persistence/event-schema-registry.js';
import { OutboxMapper } from '../../../../shared/infrastructure/persistence/outbox.mapper.js';
import { IDENTITY_PROVIDER_UPDATED } from '../../../domain/agent-identity-provider.js';

const ids = new FakeIdGenerator();
const ctx = new DefaultDomainContextFactory(new FakeClock(), ids).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'environment' } });
const aggregate = { type: 'AgentIdentityProvider', id: ids.next(), productId: null };

/** The registry the identity module fills at boot: what the dispatcher reads an outbox row with. */
function identityMapper(): OutboxMapper {
  const registry = new EventSchemaRegistry();
  for (const [type, schema] of Object.entries(identityEventSchemas)) registry.register(type, schema);
  return new OutboxMapper(registry);
}

describe('a provider update recorded by a newer release (rolling deploy or rollback)', () => {
  it('becomes an envelope naming only the fields this release knows, instead of a poison row', () => {
    const mapper = identityMapper();
    const recorded = mapper.toDocument(eventOf(IDENTITY_PROVIDER_UPDATED, aggregate, { providerId: aggregate.id, slug: 'acme-sso', fields: ['displayName'] }, ctx), { aggregateVersion: 2 });
    const newer = { ...recorded, payload: { ...recorded.payload, fields: ['displayName', 'logoutUrl'] } };

    expect(mapper.toEnvelope(newer).payload).toEqual({ providerId: aggregate.id, slug: 'acme-sso', fields: ['displayName'] });
  });

  it('reads an update of only fields it does not know as an update with no field it can name, never as a poison row', () => {
    const mapper = identityMapper();
    const recorded = mapper.toDocument(eventOf(IDENTITY_PROVIDER_UPDATED, aggregate, { providerId: aggregate.id, slug: 'acme-sso', fields: ['displayName'] }, ctx), { aggregateVersion: 2 });
    const newer = { ...recorded, payload: { ...recorded.payload, fields: ['logoutUrl'] } };

    expect(mapper.toEnvelope(newer).payload).toEqual({ providerId: aggregate.id, slug: 'acme-sso', fields: [] });
  });

  it('refuses to record an update that names no field: only a newer release\'s row can parse to an empty list', () => {
    expect(() => identityMapper().toDocument(eventOf(IDENTITY_PROVIDER_UPDATED, aggregate, { providerId: aggregate.id, slug: 'acme-sso', fields: [] }, ctx), { aggregateVersion: 2 })).toThrow(InvalidEventPayloadError);
  });

  it('stores only the names it knows when it records an update itself', () => {
    const doc = identityMapper().toDocument(eventOf(IDENTITY_PROVIDER_UPDATED, aggregate, { providerId: aggregate.id, slug: 'acme-sso', fields: ['accountManagementUrl'] }, ctx), { aggregateVersion: 3 });
    expect(doc.payload).toEqual({ providerId: aggregate.id, slug: 'acme-sso', fields: ['accountManagementUrl'] });
  });
});
