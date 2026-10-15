import { describe, expect, it, vi } from 'vitest';
import { browserTimeZone, cleanPrefix, cleanProductName, createProduct, productFieldOf, timeZoneChoices } from '../products';

const refusal = (code: string) => Object.assign(new Error(code), { statusCode: 409, data: { data: { code } } });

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

  it('says it could not tell when the answer has no id: there is no product to go to', async () => {
    expect(await createProduct(vi.fn().mockResolvedValue({}), input)).toEqual({ ok: false, code: 'UNKNOWN' });
  });
});

describe('which field a refusal belongs to', () => {
  it('puts a taken prefix next to the prefix', () => {
    expect(productFieldOf('PRODUCT_PREFIX_TAKEN')).toBe('prefix');
  });

  // The form checks the name and the prefix (the reserved one included) before asking, so the product data the API can still refuse is the zone: one the browser
  // offers that the API does not know, or a fixed offset (ADR-0058 §2).
  it('puts INVALID_PRODUCT_DATA next to the time zone', () => {
    expect(productFieldOf('INVALID_PRODUCT_DATA')).toBe('timeZone');
  });

  it.each(['PRODUCT_ADMINISTRATION_NOT_ALLOWED', 'PRODUCT_OWNER_UNAVAILABLE', 'UNKNOWN'])('leaves %s to the form as a whole', (code) => {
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
