import type { Option } from '../../../shared/kernel/result.js';

/** What a platform admin reads of a company (ADR-0032): its name and its e-mail domains. Neither is personal data nor ticket content. */
export interface CompanyRow {
  readonly id: string;
  readonly name: string;
  /** Normalized (`normalizeDomain`), in the order they were added. */
  readonly domains: readonly string[];
}

export interface CompanyListCriteria {
  /** Where the previous page ended: the id of its last row; the first page has none. */
  readonly after?: string;
  /** The most rows to answer, newest first. */
  readonly limit: number;
}

/**
 * The read side of the companies (docs/04 "Administración de la configuración"): a listing is a read with its own projection, never a load of every aggregate. The registry is
 * shared by every product, so a list has no product to filter by; the order is the id of the company, newest first (UUIDv7 is the order of creation, which no write changes),
 * served by the id index every collection has.
 */
export interface CompanyReader {
  /** At most `limit` rows, with ids older than `after` when it is given. A cursor that is not an id answers nothing. */
  page(criteria: CompanyListCriteria): Promise<readonly CompanyRow[]>;
  /** `None` for a company that does not exist and for a value that is not an id (the use case asks with the canonical id, but a reader must not throw on text). */
  findById(id: string): Promise<Option<CompanyRow>>;
}
