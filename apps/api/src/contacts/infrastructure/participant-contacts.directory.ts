import type { ParticipantContact, ParticipantContactsDirectory } from '../../ticketing/application/ports/participant-contacts.directory.js';
import type { ContactReader } from '../application/ports/contact.reader.js';
import { normalizeEmail } from '../domain/email.js';

/**
 * What the contacts context offers ticketing to name the participants of a ticket (ADR-0127 §1): one read by address, keeping only the contacts KNOWN in the
 * ticket's product (ADR-0032, ADR-0057 §2), each answered under the address as the ticket keeps it. Nothing is logged: the answer is personal data.
 */
export class ContactsParticipantDirectory implements ParticipantContactsDirectory {
  constructor(private readonly reader: ContactReader) {}

  async contactsByAddresses(addresses: readonly string[], productId: string): Promise<readonly ParticipantContact[]> {
    const rows = await this.reader.findByEmails(addresses);
    const known = new Map(rows.filter((row) => row.knownInProductIds.includes(productId)).map((row) => [row.email, row]));
    return addresses.flatMap((address) => {
      const email = normalizeEmail(address);
      const row = email === undefined ? undefined : known.get(email);
      return row === undefined ? [] : [{ address, contactId: row.id, displayName: row.displayName }];
    });
  }
}
