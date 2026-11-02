/**
 * Decision D3: the files of a product's signature that a reply not yet sent shows inline. A reply keeps its signature as it was written (ADR-0048 §8, ADR-0087 §5),
 * so a file detached since may still have to leave with it: the purge skips it now and takes it once the reply left.
 *
 * The ticketing context implements it (`UnsentReplySignatureFilesReader`, bound through its `TicketStoreModule`): products never reads messages itself.
 */
export interface SignatureFilesInUseReader {
  /** The ids of those files, in the organization of the context, canonical. */
  filesInUnsentReplies(): Promise<ReadonlySet<string>>;
}
