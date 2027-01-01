import type { ParticipantContact, ParticipantContactsDirectory, ParticipantNames } from '../../ticketing/application/ports/participant-contacts.directory.js';
import { MAX_EMAIL_LOOKUP } from '../application/ports/contact.reader.js';
import type { ContactReader } from '../application/ports/contact.reader.js';
import { normalizeEmail } from '../domain/email.js';

/**
 * What the contacts context offers ticketing to name the participants of a ticket (ADR-0127 §1): one read by address, keeping only the contacts KNOWN in the
 * ticket's product (ADR-0032, ADR-0057 §2), each answered under the address as the ticket keeps it. One whose data are frozen is not named (ADR-0191 §5). Nothing is
 * logged: the answer is personal data.
 */
export class ContactsParticipantDirectory implements ParticipantContactsDirectory, ParticipantNames {
  constructor(private readonly reader: ContactReader) {}

  async contactsByAddresses(addresses: readonly string[], productId: string): Promise<readonly ParticipantContact[]> {
    const rows = await this.reader.findByEmails(addresses);
    const known = new Map(rows.filter((row) => row.knownInProductIds.includes(productId) && row.frozenAt === undefined).map((row) => [row.email, row]));
    return addresses.flatMap((address) => {
      const email = normalizeEmail(address);
      const row = email === undefined ? undefined : known.get(email);
      return row === undefined ? [] : [{ address, contactId: row.id, displayName: row.displayName }];
    });
  }

  async namesOf(addresses: readonly string[]): Promise<ReadonlyMap<string, string>> {
    const names = new Map<string, string>();
    for (let from = 0; from < addresses.length; from += MAX_EMAIL_LOOKUP) {
      const asked = addresses.slice(from, from + MAX_EMAIL_LOOKUP);
      const byEmail = new Map((await this.reader.findByEmails(asked)).map(({ email, displayName }) => [email, displayName]));
      for (const address of asked) {
        const name = byEmail.get(normalizeEmail(address) ?? '');
        if (name !== undefined) names.set(address, name);
      }
    }
    return names;
  }
}
