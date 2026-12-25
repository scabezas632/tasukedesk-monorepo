import type { TenantId } from '../../../shared/kernel/tenant-id.js';

/** Where the public pages of the certificates answer. */
export interface CertificateAddress {
  /** Without a trailing slash. */
  readonly url: string;
  /** Whether it is the one the installation keeps for its customers (ADR-0170 §8); if not, it is its own. */
  readonly forCustomers: boolean;
}

/** ADR-0170 §7, §8: the links of the certificates that are public. */
export interface CertificateLinks {
  readonly address: CertificateAddress;
  /** What a new link ends in: nobody can guess it, and it says which organization it is of, since who opens it says nothing. */
  codeFor(tenantId: TenantId): string;
  /** The organization it says; `undefined` for what is not a code. */
  tenantOf(code: string): TenantId | undefined;
  urlOf(code: string): string;
}
