/** Where the files for the persons are kept, in the organization of the work in progress. Its writes join no unit of work. */
export interface DataFileStore {
  /** Answers its size. Writing one again replaces it. */
  put(fileId: string, content: AsyncIterable<Uint8Array>): Promise<number>;
  open(fileId: string): Promise<AsyncIterable<Uint8Array> | undefined>;
  /** Deleting what is not there is fine. */
  delete(fileId: string): Promise<void>;
}
