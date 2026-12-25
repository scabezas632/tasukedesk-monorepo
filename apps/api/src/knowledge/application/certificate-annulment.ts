import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { None } from '../../shared/kernel/result.js';
import type { Option, Result } from '../../shared/kernel/result.js';
import type { CertificateAnnulledError, CertificateNotFoundError, InvalidAnnulmentError } from '../domain/certificate.errors.js';
import type { CertificateRepository } from '../domain/certificate.repository.js';
import type { Certificate, CertificateSnapshot } from '../domain/certificate.js';
import { changeCertificate } from './change-certificate.js';
import type { KnowledgeAccessPolicy } from './knowledge-access.policy.js';

/** The certificate of somebody, as an editor is told of it next to their name. */
export interface IssuedCertificate {
  readonly id: string;
  readonly issuedAt: Date;
  /** `null` while it is valid. */
  readonly annulment: { readonly at: Date; readonly reason: string } | null;
}

export const issuedCertificateOf = ({ id, issuedAt, annulment }: CertificateSnapshot): IssuedCertificate => ({
  id,
  issuedAt,
  annulment: annulment === null ? null : { at: annulment.at, reason: annulment.reason },
});

export interface AnnulCertificateCommand {
  readonly actor: ActorRef;
  readonly certificateId: string;
  readonly reason: string;
  readonly correlationId?: string | undefined;
}

/** ADR-0170 §7, §9: an editor of the product annuls a certificate, for good and with a reason. Whoever is not one is told there is no such certificate. */
export class AnnulCertificate {
  constructor(private readonly deps: { readonly certificates: Pick<CertificateRepository, 'findById' | 'save'>; readonly policy: KnowledgeAccessPolicy; readonly contexts: DomainContextFactory }) {}

  async execute({ actor, certificateId, reason, correlationId }: AnnulCertificateCommand): Promise<Result<IssuedCertificate, CertificateNotFoundError | InvalidAnnulmentError | CertificateAnnulledError | ConcurrencyError>> {
    const { certificates, policy, contexts } = this.deps;
    const find = async (): Promise<Option<Certificate>> => {
      const found = await certificates.findById(certificateId);
      return found.isSome() && policy.allows(actor, found.unwrap().productId, 'EDITOR') ? found : None;
    };
    return (await changeCertificate(certificates, find, (certificate) => certificate.annul(reason, contexts.create({ actor, correlationId })))).map(issuedCertificateOf);
  }
}
