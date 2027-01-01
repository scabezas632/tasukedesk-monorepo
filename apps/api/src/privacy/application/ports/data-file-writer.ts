import type { DataFileCounts, FileLanguage } from '../../domain/data-file.js';
import type { ExternalDestination } from '../../domain/external-erasure.js';
import type { DisclosedContact, DisclosedIncident, DisclosedLearning, DisclosedSurvey, DisclosedTicket } from './person-data.js';

/** Everything the file says (ADR-0191 §3). */
export interface DataFileInput {
  readonly language: FileLanguage;
  readonly timeZone: string;
  readonly organizationName: string;
  readonly requestNumber: string;
  readonly preparedAt: Date;
  readonly contacts: readonly DisclosedContact[];
  /** Every address of the person. */
  readonly addresses: readonly string[];
  readonly tickets: AsyncIterable<DisclosedTicket>;
  /** `undefined` when its content is not there any more. */
  openFile(fileId: string): Promise<AsyncIterable<Uint8Array> | undefined>;
  readonly surveys: readonly DisclosedSurvey[];
  readonly learning: DisclosedLearning;
  readonly incidents: readonly DisclosedIncident[];
  readonly extract: string;
  /** How many texts about the person are left out. */
  readonly withheld: number;
  /** In how many tickets each service has something, only where there is. */
  readonly external: ReadonlyArray<{ readonly destination: ExternalDestination; readonly tickets: number }>;
  /** How long the files of a ticket are kept; `null` without a limit. */
  readonly filesKeptDays: number | null;
}

export interface DataFileWriter {
  /** It is written as it is read. `counts` is right once `content` came to its end. */
  write(input: DataFileInput): { readonly content: AsyncIterable<Uint8Array>; counts(): DataFileCounts };
}
