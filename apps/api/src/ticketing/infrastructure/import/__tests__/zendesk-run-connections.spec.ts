import { describe, expect, it } from 'vitest';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { EnvZendeskRunConnections } from '../zendesk-run-connections.js';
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
