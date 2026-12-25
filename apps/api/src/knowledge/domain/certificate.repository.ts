import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { Option, Result } from '../../shared/kernel/result.js';
import type { Certificate, CertificateSnapshot } from './certificate.js';

/** The `certificates` collection (ADR-0170 §7), in the organization of the context: at most one per person and thing. */
export interface CertificateRepository {
  /** Any letter case of the id finds it; a value that is not an id finds nothing. */
  findById(id: string): Promise<Option<Certificate>>;
  /** The one the person has of this article or path. */
  findOf(contactId: string, subjectId: string): Promise<Option<Certificate>>;
  /** The one whose link has this code, public now or not: whether its page answers is for whoever asks to say. */
  findByCode(code: string): Promise<Option<Certificate>>;
  /**
   * Writes the certificate with its events (ADR-0021), conditional on the version it was loaded with. A stale write, and a second one of the same thing for the same person, is
   * `Err(ConcurrencyError)` and writes nothing: the unit of work it is in ends there, and what the other one wrote is read after it.
   */
  save(certificate: Certificate): Promise<Result<void, ConcurrencyError>>;
  /** Those of the person in these products, annulled ones included, in no order. */
  listOf(contactId: string, productIds: readonly string[]): Promise<readonly CertificateSnapshot[]>;
  /** Those of this article or path that these people have, by the id of the person. */
  ofPeople(subjectId: string, contactIds: readonly string[]): Promise<ReadonlyMap<string, CertificateSnapshot>>;
  /** How many the person has in each of these products; one where they have none is not named. */
  countByProduct(contactId: string, productIds: readonly string[]): Promise<ReadonlyMap<string, number>>;
  /** Erases those of the person in the product, and says how many. Joins the unit of work it is called in. */
  erase(contactId: string, productId: string): Promise<number>;
}
