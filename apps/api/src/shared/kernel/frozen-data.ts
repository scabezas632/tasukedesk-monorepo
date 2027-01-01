import { isPrivacyOfficer } from './actor-ref.js';
import type { ActorRef } from './actor-ref.js';
import { ERASED_PERSON } from './erased-person.js';

/**
 * Who the data that are frozen are shown to be of (ADR-0191 §5): nobody, and the same nobody of the ones that were erased, which has no page to open. The name is for whoever
 * reads the raw answer: the panel has its own words, by `contentWithheld`.
 */
export const FROZEN_PERSON = Object.freeze({ id: ERASED_PERSON.id, displayName: 'Frozen data', email: ERASED_PERSON.email });

/** What a ticket or a contact keeps of it: since when its data are frozen, and since when they are not there any more. */
export interface FrozenData {
  readonly frozenAt?: Date | null | undefined;
  readonly erasedAt?: Date | null | undefined;
}

/** What an answer says of it. `contentWithheld` only to whoever is not shown the content. */
export interface FrozenMark {
  readonly frozenAt?: Date;
  readonly contentWithheld?: true;
}

/** Whether there are data and they are frozen. Once they are erased nothing is left to withhold. */
export const isFrozenData = ({ frozenAt, erasedAt }: FrozenData): boolean => frozenAt instanceof Date && !(erasedAt instanceof Date);

/** Nobody uses data that are frozen, and only the privacy officer reads them. For the views of the agents: the person still reads their own. */
export const isWithheldFrom = (actor: ActorRef, data: FrozenData): boolean => isFrozenData(data) && !isPrivacyOfficer(actor);

export const frozenMarkOf = (actor: ActorRef, data: FrozenData): FrozenMark =>
  !isFrozenData(data) ? {} : { frozenAt: data.frozenAt as Date, ...(isPrivacyOfficer(actor) ? {} : { contentWithheld: true as const }) };
