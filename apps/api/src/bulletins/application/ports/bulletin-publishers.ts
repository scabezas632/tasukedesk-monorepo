/** Implemented by the identity context, over the organization of the work in progress: who may publish in Shirase now (ADR-0173 §9). */
export interface BulletinPublishers {
  /** The active agents with the role Publicador, and the administrators of the organization. */
  publisherIds(): Promise<readonly string[]>;
}
