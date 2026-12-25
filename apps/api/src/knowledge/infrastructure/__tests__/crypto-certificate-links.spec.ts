import { describe, expect, it } from 'vitest';
import { OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { TenantId } from '../../../shared/kernel/tenant-id.js';
import { CryptoCertificateLinks } from '../crypto-certificate-links.js';

/** ADR-0170 §7, §8: whoever has the link of a certificate reads it, so nobody may guess one. */
describe('the links of the certificates', () => {
  const links = new CryptoCertificateLinks('https://academia.example.com', 'https://desk.example.com/api');

  it('end in a code that is another one each time, and that says its organization', () => {
    const codes = Array.from({ length: 200 }, (_, turn) => links.codeFor(turn % 2 === 0 ? TEST_TENANT_ID : OTHER_TENANT_ID));
    expect(new Set(codes.map((code) => code.slice(22))).size).toBe(200); // all that is not the organization
    expect(codes.every((code) => /^[A-Za-z0-9_-]{43}$/.test(code))).toBe(true);
    expect(codes.slice(0, 2).map((code) => links.tenantOf(code))).toEqual([TEST_TENANT_ID, OTHER_TENANT_ID]);
    expect(links.tenantOf(links.codeFor(TenantId('ffffffff-ffff-ffff-ffff-ffffffffffff')))).toBe('ffffffff-ffff-ffff-ffff-ffffffffffff');
  });

  it('are at the address of the customers; without one, at that of the API, with its path; without any, on this machine', () => {
    const [own, local] = [new CryptoCertificateLinks(undefined, 'https://desk.example.com/api'), new CryptoCertificateLinks(undefined, undefined)];
    expect([links, own, local].map((one) => one.urlOf('abc'))).toEqual([
      'https://academia.example.com/v1/public/certificates/abc',
      'https://desk.example.com/api/v1/public/certificates/abc',
      'http://localhost:3000/v1/public/certificates/abc',
    ]);
    expect([links, own, local].map(({ address }) => address)).toEqual([
      { url: 'https://academia.example.com', forCustomers: true },
      { url: 'https://desk.example.com/api', forCustomers: false },
      { url: 'http://localhost:3000', forCustomers: false },
    ]);
  });

  it.each([['nothing', ''], ['a shorter one', 'a'.repeat(42)], ['a longer one', 'a'.repeat(44)], ['other characters', `${'a'.repeat(42)}=`], ['a line after it', `${'a'.repeat(42)}Q\n`]])('name no organization with %s', (_, code) => {
    expect(links.tenantOf(code)).toBeUndefined();
  });

  it('are one for each certificate: the same bytes written another way are no code', () => {
    const code = links.codeFor(TEST_TENANT_ID);
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
    const other = `${code.slice(0, -1)}${alphabet.charAt(alphabet.indexOf(code.slice(-1)) + 1)}`;
    expect(Buffer.from(other, 'base64url').equals(Buffer.from(code, 'base64url'))).toBe(true);
    expect(links.tenantOf(other)).toBeUndefined();
  });
});
