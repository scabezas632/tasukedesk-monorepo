// The certificates of the in-memory fake (ADR-0170 §7). DEVELOPMENT AND TESTS ONLY, as `fake-api.ts`. It issues them the first time they are opened and issues them again as the real one does
// (`apps/api/src/knowledge/application/customer-certificates.ts`), in memory until the server stops.
import type { CustomerCertificate, OfferedCertificate, OfferedCertificateList } from '@tasuke/sdk';

/** What a customer did that gives a certificate, under the id of its article or its path. */
export interface Earned extends Pick<OfferedCertificate, 'id' | 'kind' | 'title' | 'examNumber'> {
  readonly at: string;
}

interface Issued {
  readonly earned: Earned;
  readonly name: string;
  readonly issuedAt: string;
  readonly annulledAt: string | null;
}

export type Refusal = 'CERTIFICATE_NOT_FOUND' | 'CERTIFICATE_NAME_MISSING' | 'CERTIFICATE_ANNULLED';

export class FakeCertificates {
  private readonly academyName: string;
  private readonly issued = new Map<string, Issued>();

  constructor(academyName: string) {
    this.academyName = academyName;
  }

  list(customer: string, earned: readonly Earned[]): OfferedCertificateList {
    const items = [...earned].sort((a, b) => b.at.localeCompare(a.at)).map((one) => this.offer(one, this.of(customer, one.id)?.annulledAt ?? null));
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

  /** What an editor does in the panel. */
  annul(customer: string, id: string, now: Date): void {
    const certificate = this.of(customer, id);
    if (certificate !== undefined) this.issued.set(`${customer} ${id}`, { ...certificate, annulledAt: now.toISOString() });
  }

  private of(customer: string, id: string): Issued | undefined {
    return this.issued.get(`${customer} ${id}`);
  }

  private offer({ id, kind, title, examNumber, at }: Earned, annulledAt: string | null): OfferedCertificate {
    return { id, kind, title, academyName: this.academyName, examNumber, earnedOn: at.slice(0, 10), annulledAt };
  }

  private view(customer: string, id: string, currentName: string): CustomerCertificate | Refusal {
    const certificate = this.of(customer, id);
    if (certificate === undefined) return 'CERTIFICATE_NOT_FOUND';
    const { earned, name, issuedAt, annulledAt } = certificate;
    return { ...this.offer(earned, annulledAt), name, currentName: currentName === '' ? null : currentName, logo: { light: null, dark: null }, issuedAt } satisfies CustomerCertificate;
  }
}
