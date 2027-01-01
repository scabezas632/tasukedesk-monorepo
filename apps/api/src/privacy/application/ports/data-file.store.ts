/**
 * Where the files for the persons are (ADR-0191 §3). Each try that writes one has a content of its own, so that two runners with the same task never touch what the other wrote,
 * whatever the store does with a content that is written twice.
 */
export interface DataFileStore {
  /** Answers its size. */
  put(fileId: string, attempt: number, content: AsyncIterable<Uint8Array>): Promise<number>;
  open(fileId: string, attempt: number): Promise<AsyncIterable<Uint8Array> | undefined>;
  /** Deleting what is not there is fine. */
  delete(fileId: string, attempt: number): Promise<void>;
}
