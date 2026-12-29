// The certificates of the in-memory fake (ADR-0170 §7). DEVELOPMENT AND TESTS ONLY, as `fake-api.ts`. It issues them the first time they are opened and issues them again as the real one does
// (`apps/api/src/knowledge/application/customer-certificates.ts`), and shares them, in memory until the server stops.
import { randomBytes } from 'node:crypto';
import type { CertificateLook, CertificatePublicLink, CustomerCertificate, OfferedCertificate, OfferedCertificateList } from '@tasuke/sdk';
import { DEMO_CODE } from './demo-code.ts';

/** What a customer did that gives a certificate, under the id of its article or its course. */
export interface Earned extends Pick<OfferedCertificate, 'id' | 'kind' | 'title' | 'examNumber'> {
  readonly at: string;
}

interface Issued {
  readonly earned: Earned;
  readonly name: string;
  readonly issuedAt: string;
  readonly annulledAt: string | null;
  /** Its code stays the same however often it is turned off and on. */
  readonly link?: { readonly code: string; readonly shared: boolean };
}

export type Refusal = 'CERTIFICATE_NOT_FOUND' | 'CERTIFICATE_NAME_MISSING' | 'CERTIFICATE_ANNULLED' | 'CERTIFICATE_LINK_NOT_OFFERED';

/** That of a product with neither a brand nor a design of its own. Nothing signs the certificates of the fake. */
export const DEFAULT_LOOK: CertificateLook = {
  design: { header: 'band', frame: 'classic', medal: true, title: { es: 'Certificado', en: 'Certificate' } },
  brand: { logo: null, header: '#1e3a8a', headerInk: '#ffffff', accent: '#1e3a8a', ink: '#111827', soft: '#585d68' },
};

/** Where the public pages of the certificates would be: nothing answers there. */
const PUBLIC_PAGES = 'https://academia.example.com/v1/public/certificates';

export class FakeCertificates {
  private readonly academyName: string;
  private readonly issued = new Map<string, Issued>();
  /** The customers whose product offers no public links: a setting of the product, which the tests that run at once would share. */
  private readonly withoutLinks = new Set<string>();

  constructor(academyName: string) {
    this.academyName = academyName;
  }

  /** `currentName`: what the product calls the customer now; empty without one. */
  list(customer: string, earned: readonly Earned[], currentName: string): OfferedCertificateList {
    const offersLinks = !this.withoutLinks.has(customer);
    const items = [...earned]
      .sort((a, b) => b.at.localeCompare(a.at))
      .map((one) => {
        const issued = this.of(customer, one.id);
        const publicLink = this.publicLink(issued ?? { annulledAt: null }, offersLinks);
        return { ...this.offer(one, issued?.annulledAt ?? null), name: issued?.name ?? (currentName || null), publicLink };
      });
    return { items } satisfies OfferedCertificateList;
  }

  open(customer: string, earned: Earned | undefined, name: string, now: Date): CustomerCertificate | Refusal {
    if (earned === undefined) return 'CERTIFICATE_NOT_FOUND';
    if (this.of(customer, earned.id) === undefined) {
      if (name === '') return 'CERTIFICATE_NAME_MISSING';
      this.issued.set(`${customer} ${earned.id}`, { earned, name, issuedAt: now.toISOString(), annulledAt: null });
    }
    return this.view(customer, earned.id, name);
  }

  correct(customer: string, id: string, name: string, now: Date): CustomerCertificate | Refusal {
    const certificate = this.of(customer, id);
    if (certificate === undefined) return 'CERTIFICATE_NOT_FOUND';
    if (certificate.annulledAt !== null) return 'CERTIFICATE_ANNULLED';
    if (name === '') return 'CERTIFICATE_NAME_MISSING';
    if (certificate.name !== name) this.issued.set(`${customer} ${id}`, { ...certificate, name, issuedAt: now.toISOString() });
    return this.view(customer, id, name);
  }

  share(customer: string, id: string, shared: boolean, name: string): CustomerCertificate | Refusal {
    const certificate = this.of(customer, id);
    if (certificate === undefined) return 'CERTIFICATE_NOT_FOUND';
    const { link, annulledAt } = certificate;
    if (shared && this.withoutLinks.has(customer)) return 'CERTIFICATE_LINK_NOT_OFFERED';
    if (shared && annulledAt !== null) return 'CERTIFICATE_ANNULLED';
    if (shared || link !== undefined) this.issued.set(`${customer} ${id}`, { ...certificate, link: { code: link?.code ?? randomBytes(32).toString('base64url'), shared } });
    return this.view(customer, id, name);
  }

  /** What the administrator of the product does in the panel, seen by one customer. */
  offerLinks(customer: string, offered: boolean): void {
    if (offered) this.withoutLinks.delete(customer);
    else this.withoutLinks.add(customer);
  }

  /** What an editor does in the panel. */
  annul(customer: string, id: string, now: Date): void {
    const certificate = this.of(customer, id);
    if (certificate !== undefined) this.issued.set(`${customer} ${id}`, { ...certificate, annulledAt: now.toISOString() });
  }

  private of(customer: string, id: string): Issued | undefined {
    return this.issued.get(`${customer} ${id}`);
  }

  private offer({ id, kind, title, examNumber, at }: Earned, annulledAt: string | null): Omit<OfferedCertificate, 'name' | 'publicLink'> {
    return { id, kind, title, academyName: this.academyName, examNumber, earnedOn: at.slice(0, 10), annulledAt, ...DEFAULT_LOOK, signature: null };
  }

  private view(customer: string, id: string, currentName: string): CustomerCertificate | Refusal {
    const certificate = this.of(customer, id);
    if (certificate === undefined) return 'CERTIFICATE_NOT_FOUND';
    const { earned, name, issuedAt, annulledAt } = certificate;
    const publicLink = this.publicLink(certificate, !this.withoutLinks.has(customer));
    const qr = publicLink?.url ? DEMO_CODE : null;
    return { ...this.offer(earned, annulledAt), name, currentName: currentName === '' ? null : currentName, issuedAt, publicLink, qr } satisfies CustomerCertificate;
  }

  private publicLink({ link, annulledAt }: Pick<Issued, 'link' | 'annulledAt'>, offered: boolean): CertificatePublicLink | null {
    if (link?.shared === true) return { shared: true, url: offered ? `${PUBLIC_PAGES}/${link.code}` : null };
    return offered && annulledAt === null ? { shared: false, url: null } : null;
  }
}
