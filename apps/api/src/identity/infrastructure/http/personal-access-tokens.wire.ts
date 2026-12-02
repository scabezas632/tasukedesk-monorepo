import { z } from 'zod';
import type { PersonalAccessTokenRow } from '../../application/ports/personal-access-token.reader.js';

/** The id of a token in a path. Any text up to a bound: what is not a token's id is "not found" (404), the same as an id that does not exist. */
export const personalAccessTokenPath = z.object({ id: z.string().min(1).max(100) });
export type PersonalAccessTokenPath = z.infer<typeof personalAccessTokenPath>;

/** What a person reads of a token: the facts of the row as text instants, and nothing the row does not carry (never a secret or a hash, golden rule 10). */
export const personalAccessTokenView = (row: PersonalAccessTokenRow) => ({
  id: row.id,
  name: row.name,
  prefix: row.prefix,
  createdAt: row.createdAt.toISOString(),
  expiresAt: row.expiresAt?.toISOString() ?? null,
  lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
  revokedAt: row.revokedAt?.toISOString() ?? null,
});
