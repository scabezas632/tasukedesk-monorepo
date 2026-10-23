import { describe, expect, it } from 'vitest';
import { InvalidZendeskImportSetupError } from '../../../../domain/zendesk-import.errors.js';
import { parseZendeskMapping, zendeskMappingShape } from '../zendesk-mapping.js';
import { BRAND_ID, GROUP_ID, PRODUCT_ID, STATUS_ID, TEAM_ID } from './fake-zendesk.js';

const valid = {
  brands: { [BRAND_ID]: { productId: PRODUCT_ID, mailboxAddress: 'support@acme.example' } },
  groups: { [GROUP_ID]: TEAM_ID },
};

describe('parseZendeskMapping', () => {
  it('reads brands, groups and custom statuses, with the default priorities', () => {
    const mapping = parseZendeskMapping({ ...valid, customStatuses: { '9001': STATUS_ID } }).unwrap();

    expect(mapping.brands.get(BRAND_ID)).toEqual({ productId: PRODUCT_ID, mailboxAddress: 'support@acme.example' });
    expect(mapping.groups.get(GROUP_ID)).toBe(TEAM_ID);
    expect(mapping.customStatuses.get(9001)).toBe(STATUS_ID);
    expect(mapping.priorities).toEqual({ low: 'LOW', normal: 'NORMAL', high: 'HIGH', urgent: 'URGENT' });
  });

  it('takes a mapping without groups: every ticket then goes to its product\'s help desk', () => {
    const mapping = parseZendeskMapping({ brands: valid.brands }).unwrap();

    expect(mapping.groups.size).toBe(0);
  });

  it('lets the operator remap a priority to another Tasuke priority', () => {
    const mapping = parseZendeskMapping({ ...valid, priorities: { urgent: 'HIGH' } }).unwrap();

    expect(mapping.priorities).toEqual({ low: 'LOW', normal: 'NORMAL', high: 'HIGH', urgent: 'HIGH' });
  });

  it.each([
    ['a product id that is not an id', { ...valid, brands: { [BRAND_ID]: { productId: 'ibu', mailboxAddress: 'support@acme.example' } } }, '/brands/3601/productId'],
    ['a mailbox that is not an address', { ...valid, brands: { [BRAND_ID]: { productId: PRODUCT_ID, mailboxAddress: 'support' } } }, '/brands/3601/mailboxAddress'],
    ['a Zendesk id that is not a number', { ...valid, groups: { support: TEAM_ID } }, '/groups/support'],
    ['an unknown Tasuke priority', { ...valid, priorities: { high: 'CRITICAL' } }, '/priorities/high'],
    ['an unknown Zendesk priority', { ...valid, priorities: { blocker: 'HIGH' } }, '/priorities'],
    ['a misspelt section', { ...valid, group: {} }, ''],
    ['no brands at all', { groups: valid.groups }, '/brands'],
  ])('rejects %s, pointing at it', (_, input, pointer) => {
    const result = parseZendeskMapping(input);

    expect(result.isErr()).toBe(true);
    const error = result.unwrapErr();
    expect(error.issues.map((issue) => issue.pointer)).toContain(pointer);
  });

  it('never repeats the values it refused', () => {
    const error = parseZendeskMapping({ ...valid, brands: { [BRAND_ID]: { productId: PRODUCT_ID, mailboxAddress: 'not-an-address-but-private' } } }).unwrapErr();

    expect(JSON.stringify(error)).not.toContain('not-an-address-but-private');
    expect(error.message).not.toContain('not-an-address-but-private');
  });
});

/** ADR-0079 §3: the panel saves only a mapping that a run reads the same way (`parseZendeskMapping`), and names the refused section, never a value. */
describe('zendeskMappingShape', () => {
  it('takes a mapping the run reads', () => {
    expect(zendeskMappingShape.check(valid).isOk()).toBe(true);
  });

  it.each([
    ['a mailbox that is not an address', { brands: { [BRAND_ID]: { productId: PRODUCT_ID, mailboxAddress: 'support' } } }, 'brands'],
    ['a team that is not an id', { ...valid, groups: { [GROUP_ID]: 'tier-1' } }, 'groups'],
    ['a status that is not an id', { ...valid, customStatuses: { '9001': 'waiting' } }, 'customStatuses'],
    ['an unknown Tasuke priority', { ...valid, priorities: { high: 'CRITICAL' } }, 'priorities'],
  ] as const)('refuses %s, naming its section', (_, input, section) => {
    const refused = zendeskMappingShape.check(input as never);

    expect(refused.isErr()).toBe(true);
    expect(refused.unwrapErr()).toBeInstanceOf(InvalidZendeskImportSetupError);
    expect(refused.unwrapErr().problemField).toEqual({ field: section });
    expect(refused.unwrapErr().message).not.toContain('support');
  });
});
