import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Option, Result } from '../../shared/kernel/result.js';
import { CertificateNotFoundError } from '../domain/certificate.errors.js';
import type { CertificateRepository } from '../domain/certificate.repository.js';
import type { Certificate, CertificateSnapshot } from '../domain/certificate.js';

/** Another change of the same certificate at the same moment wins a save; reading it again and deciding over it settles it in a try or two. */
const ATTEMPTS = 3;

/** Changes the certificate `find` gives and saves it, when there is anything to save. */
export async function changeCertificate<E>(
  certificates: Pick<CertificateRepository, 'save'>,
  find: () => Promise<Option<Certificate>>,
  change: (certificate: Certificate) => Result<void, E> | Promise<Result<void, E>>,
): Promise<Result<CertificateSnapshot, E | CertificateNotFoundError | ConcurrencyError>> {
  for (let attempt = 1; ; attempt += 1) {
    const found = await find();
    if (found.isNone()) return Err(new CertificateNotFoundError());
    const certificate = found.unwrap();
    const changed = await change(certificate);
    if (changed.isErr()) return Err(changed.unwrapErr());
    const saved = certificate.peekEvents().length === 0 ? Ok(undefined) : await certificates.save(certificate);
    if (saved.isOk()) return Ok(certificate.toSnapshot());
    if (attempt === ATTEMPTS) return Err(saved.unwrapErr());
  }
}
