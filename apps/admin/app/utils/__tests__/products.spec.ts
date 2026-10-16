import { describe, expect, it, vi } from 'vitest';
import { browserTimeZone, cleanPrefix, cleanProductName, createProduct, productFieldOf, timeZoneChoices } from '../products';

const refusal = (code: string, detail?: string) => Object.assign(new Error(code), { statusCode: 409, data: { data: { code, ...(detail === undefined ? {} : { detail }) } } });
const scoped = (code: string, members: { field?: string; detail?: string }) => Object.assign(new Error(code), { statusCode: 422, data: { data: { code, ...members } } });

describe('the name of a new product', () => {
  it('is kept trimmed and in NFC, as the API keeps it', () => {
    expect(cleanProductName('  Café Facturación  ')).toEqual({ ok: true, value: 'Café Facturación' });
  });

  it('cannot be empty or blank', () => {
    expect(cleanProductName('   ')).toEqual({ ok: false, reason: 'EMPTY' });
  });

  it('counts characters as the API does: 100 fit, 101 do not', () => {
    expect(cleanProductName('é'.repeat(100))).toEqual({ ok: true, value: 'é'.repeat(100) });
    expect(cleanProductName('😀'.repeat(101))).toEqual({ ok: false, reason: 'TOO_LONG' });
  });
});

describe('the prefix of a new product (ADR-0018)', () => {
  it.each([
    ['IBU', 'IBU'],
    ['ab', 'AB'],
    [' fact ', 'FACT'],
    ['ABCDE', 'ABCDE'],
  ])('takes %j as %j: the API only keeps uppercase letters, so what is typed is raised', (typed, kept) => {
    expect(cleanPrefix(typed)).toEqual({ ok: true, value: kept });
  });

  it('cannot be empty', () => {
    expect(cleanPrefix('  ')).toEqual({ ok: false, reason: 'EMPTY' });
  });

  it.each(['A', 'ABCDEF', 'AB1', 'Ñandú', 'AB-C', 'A B'])('refuses %j: 2 to 5 letters from A to Z', (typed) => {
    expect(cleanPrefix(typed)).toEqual({ ok: false, reason: 'FORMAT' });
  });

  it('refuses TRI, which numbers the tickets still in triage', () => {
    expect(cleanPrefix('tri')).toEqual({ ok: false, reason: 'RESERVED' });
  });
});

describe('creating a product', () => {
  const input = { name: 'Facturación', prefix: 'FAC', timeZone: 'America/Santiago', ownerMembership: true };

  it('asks the BFF for it and hands back its id', async () => {
    const api = vi.fn().mockResolvedValue({ id: 'p9' });
    expect(await createProduct(api, input)).toEqual({ ok: true, id: 'p9' });
    expect(api).toHaveBeenCalledWith('/api/products', { method: 'POST', body: input });
  });

  it('sends the choice not to be its owner as it is', async () => {
    const api = vi.fn().mockResolvedValue({ id: 'p9' });
    await createProduct(api, { ...input, ownerMembership: false });
    expect(api).toHaveBeenCalledWith('/api/products', { method: 'POST', body: { ...input, ownerMembership: false } });
  });

  it('says why the API refused', async () => {
    expect(await createProduct(vi.fn().mockRejectedValue(refusal('PRODUCT_PREFIX_TAKEN')), input)).toEqual({ ok: false, code: 'PRODUCT_PREFIX_TAKEN' });
  });

  // The API names the field of INVALID_PRODUCT_DATA in the `field` member of its problem (ADR-0014); the BFF forwards it as it is.
  it.each(['name', 'prefix', 'timeZone'] as const)('says which field the API named in the field member: %s', async (field) => {
    expect(await createProduct(vi.fn().mockRejectedValue(scoped('INVALID_PRODUCT_DATA', { field })), input)).toEqual({ ok: false, code: 'INVALID_PRODUCT_DATA', field });
  });

  it('reads the field member over the detail sentence', async () => {
    expect(await createProduct(vi.fn().mockRejectedValue(scoped('INVALID_PRODUCT_DATA', { field: 'prefix', detail: 'Invalid product data: name' })), input)).toEqual({ ok: false, code: 'INVALID_PRODUCT_DATA', field: 'prefix' });
  });

  it('names no field when the member names one the form does not have, without falling back to the detail', async () => {
    expect(await createProduct(vi.fn().mockRejectedValue(scoped('INVALID_PRODUCT_DATA', { field: 'color', detail: 'Invalid product data: name' })), input)).not.toHaveProperty('field');
  });

  // An API without the member (older than ADR-0014's field member) names the field only in its detail, a fixed sentence per field.
  it.each(['name', 'prefix', 'timeZone'] as const)('falls back to the detail sentence of an answer without the member: %s', async (field) => {
    expect(await createProduct(vi.fn().mockRejectedValue(refusal('INVALID_PRODUCT_DATA', `Invalid product data: ${field}`)), input)).toEqual({ ok: false, code: 'INVALID_PRODUCT_DATA', field });
  });

  it.each([
    ['a field the form does not have', refusal('INVALID_PRODUCT_DATA', 'Invalid product data: color')],
    ['no detail', refusal('INVALID_PRODUCT_DATA')],
    ['a sentence that only contains a field', refusal('INVALID_PRODUCT_DATA', 'Something about timeZone')],
    ['the sentence under another code', refusal('PRODUCT_OWNER_UNAVAILABLE', 'Invalid product data: name')],
  ])('names no field for %s', async (_, error) => {
    expect(await createProduct(vi.fn().mockRejectedValue(error), input)).not.toHaveProperty('field');
  });

  it('says it could not tell when the answer has no id: there is no product to go to', async () => {
    expect(await createProduct(vi.fn().mockResolvedValue({}), input)).toEqual({ ok: false, code: 'UNKNOWN' });
  });
});

describe('which field a refusal belongs to', () => {
  it('puts a taken prefix next to the prefix', () => {
    expect(productFieldOf('PRODUCT_PREFIX_TAKEN')).toBe('prefix');
  });

  it.each(['name', 'prefix', 'timeZone'] as const)('puts INVALID_PRODUCT_DATA next to the field the API named: %s', (field) => {
    expect(productFieldOf('INVALID_PRODUCT_DATA', field)).toBe(field);
  });

  it.each(['PRODUCT_ADMINISTRATION_NOT_ALLOWED', 'PRODUCT_OWNER_UNAVAILABLE', 'UNKNOWN', 'INVALID_PRODUCT_DATA'])('leaves %s without a named field to the form as a whole', (code) => {
    expect(productFieldOf(code)).toBeUndefined();
  });
});

describe('the time zone of a new product (ADR-0058 §8: the zone of its SLA calendar)', () => {
  it('starts as the zone of the browser', () => {
    expect(browserTimeZone()).toBe(Intl.DateTimeFormat().resolvedOptions().timeZone);
  });

  it('is chosen among the IANA zones the browser knows, in their order', () => {
    const known = Intl.supportedValuesOf('timeZone');
    expect(timeZoneChoices(known[0]!)).toEqual(known);
    expect(timeZoneChoices('America/Santiago')).toContain('America/Santiago');
  });

  it('keeps the zone of the browser first when the list does not have it, so the form never starts on a zone it cannot show', () => {
    expect(timeZoneChoices('Etc/Unlisted')[0]).toBe('Etc/Unlisted');
    expect(timeZoneChoices('')).toEqual(Intl.supportedValuesOf('timeZone'));
  });
});
