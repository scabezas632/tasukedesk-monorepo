import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { FakeSecretSealer } from '../../../../../test/fakes/fake-secret-sealer.js';
import { InMemoryZendeskImportConnectionRepository } from '../../../../../test/in-memory/in-memory-zendesk-import-connection.repository.js';
import { expectOk } from '../../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { zendeskImportTokenContext } from '../../../application/zendesk-import-connection.js';
import { ZendeskImportConnection } from '../../../domain/zendesk-import-connection.js';
import { EnvZendeskRunConnections, StoredZendeskRunConnections } from '../zendesk-run-connections.js';
import type { ZendeskRunConnections } from '../zendesk-run-connections.js';

const PRODUCT = '0192f0a0-0000-7000-8000-000000000001';
const env = { ZENDESK_SUBDOMAIN: 'acme', ZENDESK_EMAIL: 'admin@acme.example', ZENDESK_API_TOKEN: 'secret', ZENDESK_MAPPING_FILE: '/etc/tasuke/zendesk.json' };
const mappingFile = JSON.stringify({ brands: { '3601': { productId: PRODUCT, mailboxAddress: 'support@acme.example' } } });

/** ADR-0079 §2: until the sealed connection of each organization exists, a run reaches Zendesk with the installation's environment. */
describe('EnvZendeskRunConnections', () => {
  it('answers the connection of the ZENDESK_* variables (200 requests a minute by default) and the mapping of the file they name', async () => {
    const read = (path: string) => (path === env.ZENDESK_MAPPING_FILE ? Promise.resolve(mappingFile) : Promise.reject(new Error('unexpected')));

    const connections: ZendeskRunConnections = new EnvZendeskRunConnections(env, read);
    const found = (await connections.connectionFor(TEST_TENANT_ID)).unwrap();

    expect(found.connection).toEqual({ subdomain: 'acme', email: 'admin@acme.example', apiToken: 'secret', requestsPerMinute: 200 });
    expect(found.mapping.brands.get(3601)).toEqual({ productId: PRODUCT, mailboxAddress: 'support@acme.example' });
  });

  it.each([
    ['a variable is missing', { ...env, ZENDESK_API_TOKEN: undefined }, () => Promise.resolve(mappingFile)],
    ['the subdomain is not one', { ...env, ZENDESK_SUBDOMAIN: 'acme.evil.example/' }, () => Promise.resolve(mappingFile)],
    ['the mapping file cannot be read', env, () => Promise.reject(Object.assign(new Error('ENOENT'), { code: 'ENOENT' }))],
    ['the mapping file is not JSON', env, () => Promise.resolve('{')],
    ['the mapping is not valid', env, () => Promise.resolve(JSON.stringify({ brands: { abc: {} } }))],
  ])('answers None when %s', async (_label, variables, read) => {
    const connections: ZendeskRunConnections = new EnvZendeskRunConnections(variables, read);
    expect((await connections.connectionFor(TEST_TENANT_ID)).isNone()).toBe(true);
  });
});

/** ADR-0079 §2: an API-driven run reaches Zendesk with the organization's sealed connection; the mapping still comes from the file until the setup exists (P4). */
describe('StoredZendeskRunConnections', () => {
  const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
  const ctx = () => contexts.create({ actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-0000000000e1', tenantAdmin: true, memberships: [], teamIds: [] } });
  const read = (path: string) => (path === env.ZENDESK_MAPPING_FILE ? Promise.resolve(mappingFile) : Promise.reject(new Error('unexpected')));
  const sealer = new FakeSecretSealer();

  async function connected(): Promise<InMemoryZendeskImportConnectionRepository> {
    const repository = new InMemoryZendeskImportConnectionRepository();
    const token = expectOk(await sealer.seal('stored-secret', zendeskImportTokenContext(TEST_TENANT_ID)));
    expectOk(await repository.save(expectOk(ZendeskImportConnection.connect({ subdomain: 'acme', email: 'admin@acme.example', token, requestsPerMinute: 400, testedAt: new Date() }, ctx()))));
    return repository;
  }

  it('answers the stored connection, its token unsealed for the organization, with the mapping of the file', async () => {
    const connections: ZendeskRunConnections = new StoredZendeskRunConnections(await connected(), sealer, { ZENDESK_MAPPING_FILE: env.ZENDESK_MAPPING_FILE }, read);

    const found = (await connections.connectionFor(TEST_TENANT_ID)).unwrap();

    expect(found.connection).toEqual({ subdomain: 'acme', email: 'admin@acme.example', apiToken: 'stored-secret', requestsPerMinute: 400 });
    expect(found.mapping.brands.get(3601)).toEqual({ productId: PRODUCT, mailboxAddress: 'support@acme.example' });
  });

  it('answers None without a connection, once disconnected, or without a mapping, never the environment\'s credentials', async () => {
    const empty = new StoredZendeskRunConnections(new InMemoryZendeskImportConnectionRepository(), sealer, env, read);
    expect((await empty.connectionFor(TEST_TENANT_ID)).isNone()).toBe(true);

    const repository = await connected();
    expect((await new StoredZendeskRunConnections(repository, sealer, {}, read).connectionFor(TEST_TENANT_ID)).isNone()).toBe(true);

    const connection = (await repository.find()).unwrap();
    connection.disconnect(ctx());
    expectOk(await repository.save(connection));
    expect((await new StoredZendeskRunConnections(repository, sealer, env, read).connectionFor(TEST_TENANT_ID)).isNone()).toBe(true);
  });
});
