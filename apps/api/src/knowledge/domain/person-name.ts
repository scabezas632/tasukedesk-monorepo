import { parseLine } from './text-line.js';

/** A bound ADR-0170 does not fix: as long as the name of a contact may be. */
export const MAX_PERSON_NAME = 200;

/** Something at a domain, with spaces around the sign or without them. «Ana @ Acme» is a name. */
const ADDRESS = /\S@\S|\S\s*@\s*\S+\.\S/;

/** The name of a person as others read it (ADR-0170 §7, §10): «Nunca el correo», also when their product sends it in the place of the name. One with no letter nor number, as one of invisible characters, names nobody. */
export function personNameOf(raw: string): string | undefined {
  const line = parseLine(raw, MAX_PERSON_NAME);
  if (line.isErr()) return undefined;
  const name = line.unwrap();
  // NFKC: an address written with a wide or a small sign is read as any other.
  return /[\p{L}\p{N}]/u.test(name) && !ADDRESS.test(name.normalize('NFKC')) ? name : undefined;
}
