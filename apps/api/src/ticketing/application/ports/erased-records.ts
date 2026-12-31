/** Implemented by the privacy context: what was erased with a person (ADR-0191 §8) and that what is outside would bring back. */
export interface ErasedRecords {
  /** A ticket brought from another help desk, by its `externalId`: whatever the product. */
  hasImport(externalId: string): Promise<boolean>;
  /** An e-mail, by its `Message-ID`. */
  hasEmail(messageId: string): Promise<boolean>;
}
