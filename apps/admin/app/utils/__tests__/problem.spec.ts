import { describe, expect, it } from 'vitest';
import en from '../../../i18n/locales/en.json';
import es from '../../../i18n/locales/es.json';
import { problemOpenDependencies } from '../problem';
import { problemCode, problemContrastBreaks, problemContrastViolations, problemField, problemMessageKey, problemReason } from '../problem';

const catalog = new Set(['errors.TICKET_NOT_FOUND', 'errors.UNKNOWN', 'errors.VALIDATION_FAILED']);
const has = (key: string): boolean => catalog.has(key);

describe('the code of a failed call', () => {
  it('is the code of the Problem Details the BFF forwarded', () => {
    expect(problemCode({ data: { code: 'TICKET_NOT_FOUND', title: 'Ticket not found' }, statusCode: 404 })).toBe('TICKET_NOT_FOUND');
  });

  it('is found in the body Nitro makes of the error of a BFF route, where the problem is the `data` of the error', () => {
    const fetchError = { statusCode: 409, data: { statusCode: 409, statusMessage: 'Conflict', data: { code: 'TRANSITION_NOT_ALLOWED' } } };
    expect(problemCode(fetchError)).toBe('TRANSITION_NOT_ALLOWED');
  });

  it('is UNKNOWN when the answer has no code', () => {
    expect(problemCode({ statusCode: 500 })).toBe('UNKNOWN');
    expect(problemCode(new Error('boom'))).toBe('UNKNOWN');
    expect(problemCode(undefined)).toBe('UNKNOWN');
    expect(problemCode({ data: { code: 42 } })).toBe('UNKNOWN');
  });
});

describe('the field of a failed call', () => {
  it('is the `field` member of the Problem Details the BFF forwarded: the input or the section a refusal names', () => {
    expect(problemField({ data: { data: { code: 'ZENDESK_IMPORT_SETUP_REFUSED', field: 'brands', reason: 'PRODUCT_NOT_READY' } } })).toBe('brands');
    expect(problemField({ data: { code: 'ZENDESK_CONNECTION_REFUSED', field: 'apiToken' } })).toBe('apiToken');
  });

  it('is nothing when the problem has none, or something that is not a field name', () => {
    expect(problemField({ data: { data: { code: 'TRANSITION_NOT_ALLOWED' } } })).toBeUndefined();
    expect(problemField({ data: { field: 42 } })).toBeUndefined();
    expect(problemField({ data: { field: 'not a field' } })).toBeUndefined();
  });
});

describe('the reason of a failed call', () => {
  it('is the `reason` member of the Problem Details the BFF forwarded, next to its code', () => {
    const fetchError = { statusCode: 409, data: { statusCode: 409, data: { code: 'TRANSITION_VALIDATION_FAILED', field: 'statusId', reason: 'NO_OPEN_ESCALATIONS' } } };
    expect(problemReason(fetchError)).toBe('NO_OPEN_ESCALATIONS');
    expect(problemReason({ data: { code: 'INVALID_SLA_SETTINGS', reason: 'INVALID_HOLIDAY' } })).toBe('INVALID_HOLIDAY');
  });

  it('is nothing when the problem has none, or something that is not a reason code', () => {
    expect(problemReason({ data: { data: { code: 'TRANSITION_NOT_ALLOWED' } } })).toBeUndefined();
    expect(problemReason(new Error('boom'))).toBeUndefined();
    expect(problemReason(undefined)).toBeUndefined();
    expect(problemReason({ data: { reason: 42 } })).toBeUndefined();
    expect(problemReason({ data: { reason: 'not a code' } })).toBeUndefined();
  });
});

describe('the message of a failed call', () => {
  it('is the key errors.<code> when the catalog has it', () => {
    expect(problemMessageKey('TICKET_NOT_FOUND', has)).toBe('errors.TICKET_NOT_FOUND');
  });

  it('falls back to errors.UNKNOWN for a code with no copy, and never builds a key from anything but a code', () => {
    expect(problemMessageKey('SOMETHING_NEW', has)).toBe('errors.UNKNOWN');
    expect(problemMessageKey('retryAfter', has)).toBe('errors.UNKNOWN');
    expect(problemMessageKey('../etc', has)).toBe('errors.UNKNOWN');
  });

  it.each([
    ['PRODUCT_NOT_IN_TICKET_GROUP'],
    ['AUTOMATION_RULE_ALIAS_UNAVAILABLE'],
  ])('has its own words for the ADR-0116 refusal %s in both languages', (code) => {
    for (const catalog of [es, en]) expect(problemMessageKey(code, (key) => key.split('.').reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], catalog) !== undefined)).toBe(`errors.${code}`);
  });
});

describe('problemField', () => {
  it('reads the field a refusal names, where the code is read, and only a plain identifier', () => {
    expect(problemField({ data: { data: { code: 'INVALID_CANNED_RESPONSE', field: 'topicIds' } } })).toBe('topicIds');
    expect(problemField({ data: { code: 'X', field: 'title' } })).toBe('title');
    expect(problemField({ data: { data: { code: 'X' } } })).toBeUndefined();
    expect(problemField({ data: { data: { field: '/title' } } })).toBeUndefined();
    expect(problemField(new Error('offline'))).toBeUndefined();
  });
});

describe('the contrast refusals of a failed call (ADR-0107 §20, §22)', () => {
  const violation = { theme: 'light', pair: 'edge/surface', ratio: 1.6, required: 3, field: 'colors.light.edge', suggestion: '#8d95a8' };

  it('reads the violations of WIDGET_APPEARANCE_CONTRAST_INSUFFICIENT, where the code is read', () => {
    expect(problemContrastViolations({ data: { data: { code: 'WIDGET_APPEARANCE_CONTRAST_INSUFFICIENT', violations: [violation] } } })).toEqual([violation]);
    expect(problemContrastViolations({ data: { code: 'WIDGET_APPEARANCE_CONTRAST_INSUFFICIENT', violations: [violation] } })).toEqual([violation]);
  });

  it('reads the products of WIDGET_APPEARANCE_BREAKS_PRODUCTS', () => {
    const products = [{ productId: 'p-1', productName: 'Billing', violations: [violation] }];
    expect(problemContrastBreaks({ data: { data: { code: 'WIDGET_APPEARANCE_BREAKS_PRODUCTS', products } } })).toEqual(products);
  });

  it.each([
    ['another code', { code: 'VALIDATION_FAILED', violations: [violation] }],
    ['no list', { code: 'WIDGET_APPEARANCE_CONTRAST_INSUFFICIENT' }],
    ['a value that is not a list', { code: 'WIDGET_APPEARANCE_CONTRAST_INSUFFICIENT', violations: { 0: violation } }],
  ])('reads no violations for %s', (_label, problem) => {
    expect(problemContrastViolations({ data: { data: problem } })).toBeUndefined();
  });

  it.each([
    ['a suggestion that is not a colour', { ...violation, suggestion: 'red;background:url(x)' }],
    ['a field outside the colours', { ...violation, field: 'radius' }],
    ['a field of the other theme', { ...violation, field: 'colors.dark.edge' }],
    ['a theme it does not know', { ...violation, theme: 'sepia', field: 'colors.sepia.edge' }],
    ['something that is not an object', 'edge/surface'],
  ])('drops %s and keeps the valid violations beside it', (_label, invalid) => {
    const dark = { ...violation, theme: 'dark', field: 'colors.dark.ink', pair: 'ink/surface' };
    expect(problemContrastViolations({ data: { data: { code: 'WIDGET_APPEARANCE_CONTRAST_INSUFFICIENT', violations: [violation, invalid, dark] } } })).toEqual([violation, dark]);
  });

  it('reads an empty list when none of the violations can be read: the save was still refused', () => {
    expect(problemContrastViolations({ data: { data: { code: 'WIDGET_APPEARANCE_CONTRAST_INSUFFICIENT', violations: [] } } })).toEqual([]);
  });

  it('keeps each product named in full with the violations it can read, and drops a malformed one', () => {
    const products = [
      { productId: 'p-1', violations: [violation] },
      { productId: 'p-2', productName: 'Billing', violations: [violation, { ...violation, field: 'colors.dark.edge' }] },
      { productId: 'p-3', productName: 'Ops', violations: 'x' },
      { productId: 'p-4', productName: 'Sales', violations: [{ ...violation, suggestion: 'red' }] },
    ];
    expect(problemContrastBreaks({ data: { data: { code: 'WIDGET_APPEARANCE_BREAKS_PRODUCTS', products } } })).toEqual([
      { productId: 'p-2', productName: 'Billing', violations: [violation] },
      { productId: 'p-4', productName: 'Sales', violations: [] },
    ]);
  });

  it('reads no products for another error, or when they are not a list', () => {
    expect(problemContrastBreaks({ data: { data: { code: 'WIDGET_APPEARANCE_BREAKS_PRODUCTS', products: 'p-1' } } })).toBeUndefined();
    expect(problemContrastBreaks({ data: { data: { code: 'WIDGET_APPEARANCE_CONTRAST_INSUFFICIENT', products: [] } } })).toBeUndefined();
    expect(problemContrastBreaks(new Error('offline'))).toBeUndefined();
  });
});

// ADR-0110 §3: the open dependencies a refused change of status lists, read where the code is.
describe('the open dependencies of a refusal', () => {
  it('reads the well-formed entries only', () => {
    const error = { data: { data: { code: 'TICKET_HAS_OPEN_DEPENDENCIES', openDependencies: [{ ticketId: 'd1', number: 'TI-4', productId: 'ti' }, { ticketId: 1 }, 'x'] } } };
    expect(problemOpenDependencies(error)).toEqual([{ ticketId: 'd1', number: 'TI-4', productId: 'ti' }]);
  });

  it('is empty when the refusal lists none', () => {
    expect(problemOpenDependencies({ data: { data: { code: 'TICKET_HAS_OPEN_DEPENDENCIES' } } })).toEqual([]);
  });
});
