import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { FakeSecretSealer } from '../../../../../test/fakes/fake-secret-sealer.js';
import { InMemoryZendeskImportConnectionRepository } from '../../../../../test/in-memory/in-memory-zendesk-import-connection.repository.js';
import { InMemoryZendeskImportSetupRepository } from '../../../../../test/in-memory/in-memory-zendesk-import-setup.repository.js';
import { expectOk } from '../../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { zendeskImportTokenContext } from '../../../application/zendesk-import-connection.js';
import { ZendeskImportConnection } from '../../../domain/zendesk-import-connection.js';
import { ZendeskImportSetup } from '../../../domain/zendesk-import-setup.js';
import type { ZendeskImportMapping } from '../../../domain/zendesk-import-setup.js';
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

/** ADR-0079 §2, §3: an API-driven run reaches Zendesk with the organization's sealed connection and the mapping of its setup (never the environment's). */
describe('StoredZendeskRunConnections', () => {
  const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
  const ctx = () => contexts.create({ actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-0000000000e1', tenantAdmin: true, memberships: [], teamIds: [] } });
  const sealer = new FakeSecretSealer();
  const silent = { info: () => undefined, warn: () => undefined, error: () => undefined };
  const MAPPING = { brands: { '3601': { productId: PRODUCT, mailboxAddress: 'support@acme.example' } }, groups: { '3701': PRODUCT }, customStatuses: {}, priorities: { urgent: 'HIGH' } } as const;

  async function connected(): Promise<InMemoryZendeskImportConnectionRepository> {
    const repository = new InMemoryZendeskImportConnectionRepository();
    const token = expectOk(await sealer.seal('stored-secret', zendeskImportTokenContext(TEST_TENANT_ID)));
    expectOk(await repository.save(expectOk(ZendeskImportConnection.connect({ subdomain: 'acme', email: 'admin@acme.example', token, requestsPerMinute: 400, testedAt: new Date() }, ctx()))));
    return repository;
  }
  async function setUp(mapping: ZendeskImportMapping = MAPPING): Promise<InMemoryZendeskImportSetupRepository> {
    const repository = new InMemoryZendeskImportSetupRepository();
    expectOk(await repository.save(expectOk(ZendeskImportSetup.define(mapping, 'EDITOR', ctx()))));
    return repository;
  }

  it('answers the stored connection, its token unsealed for the organization, with the mapping of the setup', async () => {
    const connections: ZendeskRunConnections = new StoredZendeskRunConnections(await connected(), await setUp(), sealer, silent);

    const found = (await connections.connectionFor(TEST_TENANT_ID)).unwrap();

    expect(found.connection).toEqual({ subdomain: 'acme', email: 'admin@acme.example', apiToken: 'stored-secret', requestsPerMinute: 400 });
    expect(found.mapping.brands.get(3601)).toEqual({ productId: PRODUCT, mailboxAddress: 'support@acme.example' });
    expect(found.mapping.groups.get(3701)).toBe(PRODUCT);
    expect(found.mapping.priorities).toMatchObject({ urgent: 'HIGH', low: 'LOW' });
  });

  it('answers None without a connection, without a setup, with a setup without brands, or once disconnected', async () => {
    expect((await new StoredZendeskRunConnections(new InMemoryZendeskImportConnectionRepository(), await setUp(), sealer, silent).connectionFor(TEST_TENANT_ID)).isNone()).toBe(true);
    const repository = await connected();
    expect((await new StoredZendeskRunConnections(repository, new InMemoryZendeskImportSetupRepository(), sealer, silent).connectionFor(TEST_TENANT_ID)).isNone()).toBe(true);
    expect((await new StoredZendeskRunConnections(repository, await setUp({ ...MAPPING, brands: {} }), sealer, silent).connectionFor(TEST_TENANT_ID)).isNone()).toBe(true);

    const connection = (await repository.find()).unwrap();
    connection.disconnect(ctx());
    expectOk(await repository.save(connection));
    expect((await new StoredZendeskRunConnections(repository, await setUp(), sealer, silent).connectionFor(TEST_TENANT_ID)).isNone()).toBe(true);
  });

  // P3 review: a sealed token that no longer opens (an unknown or rotated-out key) must fail the run as CONNECTION_UNAVAILABLE, not throw on every retry.
  it('answers None when the token does not open, logging the run and the class of the fault only', async () => {
    const lines: Array<[string, Record<string, unknown> | undefined]> = [];
    const logger = { info: () => undefined, warn: (event: string, fields?: Record<string, unknown>) => void lines.push([event, fields]), error: () => undefined };
    const broken = { available: true, seal: (plain: string, context: string) => sealer.seal(plain, context), unseal: () => Promise.reject(new Error('no key k0 for v1.sealed-token-abc')) };

    const found = await new StoredZendeskRunConnections(await connected(), await setUp(), broken, logger).connectionFor(TEST_TENANT_ID, { runId: 'run-1' });

    expect(found.isNone()).toBe(true);
    expect(lines).toEqual([['zendesk_import_connection_unsealable', { runId: 'run-1', reason: 'Error' }]]);
    expect(JSON.stringify(lines)).not.toContain('sealed-token');
  });
});
