import { randomBytes } from 'node:crypto';
import { TenantId } from '../../shared/kernel/tenant-id.js';
import type { CertificateAddress, CertificateLinks } from '../application/ports/certificate-links.js';

/** Where the API serves the page of a certificate; its code follows. */
const PATH = '/v1/public/certificates/';
/** Local development, when no address is set, as in the other links the API writes. */
const LOCAL_API_URL = 'http://localhost:3000';
/** 32 bytes in base64url without padding: the id of the organization, and 16 at random. */
const CODE = /^[A-Za-z0-9_-]{43}$/;
const ID_BYTES = 16;

/**
 * ADR-0170 §7: 128 random bits after the id of the organization. The id is only there so the public route can enter it before it reads anything (as in the link of an attachment, ADR-0157 §5); it
 * is no secret, and it proves nothing. The rest is what nobody can guess.
 */
export class CryptoCertificateLinks implements CertificateLinks {
  readonly address: CertificateAddress;

  /** `CUSTOMER_PUBLIC_URL` and, in its place, `API_PUBLIC_URL`, which may have a path. */
  constructor(customersUrl: string | undefined, apiUrl: string | undefined) {
    this.address = { url: customersUrl ?? apiUrl ?? LOCAL_API_URL, forCustomers: customersUrl !== undefined };
  }

  codeFor(tenantId: TenantId): string {
    return Buffer.concat([Buffer.from(tenantId.replaceAll('-', ''), 'hex'), randomBytes(ID_BYTES)]).toString('base64url');
  }

  tenantOf(code: string): TenantId | undefined {
    if (!CODE.test(code)) return undefined;
    const bytes = Buffer.from(code, 'base64url');
    if (bytes.toString('base64url') !== code) return undefined; // the last character has bits nobody reads
    return TenantId(bytes.toString('hex', 0, ID_BYTES).replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5'));
  }

  urlOf(code: string): string {
    return `${this.address.url}${PATH}${code}`;
  }
}
