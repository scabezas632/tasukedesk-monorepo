/** A participant of a ticket's e-mail conversation that is a contact of the organization (ADR-0127 §1). PERSONAL DATA: the address and the name. */
export interface ParticipantContact {
  /** The address as the conversation keeps it (trimmed, lower case). */
  readonly address: string;
  readonly contactId: string;
  readonly displayName: string;
}

/**
 * What the ticketing context asks of the contacts context to name the participants of a ticket (ADR-0127 §1, §3): the contacts whose address is one of
 * `addresses`, among those KNOWN in `productId` (ADR-0032, ADR-0057 §2): a contact the product does not know is never named, so its name and its directory
 * page are not revealed through a ticket. One query for every address (at most `MAX_PARTICIPANTS`). The use case asks only for a reader who may see the
 * addresses; the answer is personal data and is never logged.
 */
export interface ParticipantContactsDirectory {
  contactsByAddresses(addresses: readonly string[], productId: string): Promise<readonly ParticipantContact[]>;
}

/**
 * ADR-0191 §3: the name of every contact with one of `addresses`, by the address as it was given, whatever products know them and however many they are. Only to take those people
 * out of what somebody else is told: it is never shown, and never logged.
 */
export interface ParticipantNames {
  namesOf(addresses: readonly string[]): Promise<ReadonlyMap<string, string>>;
}
