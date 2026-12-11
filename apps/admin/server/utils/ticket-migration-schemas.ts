import { z } from 'zod';
import { uuid } from './schemas';

/**
 * ADR-0142 section 8: the shapes of what the panel sends to start a pass of tickets to the current workflow version. Only malformed requests are refused here; whether the version is still the
 * current one, whether each status has a valid destination and who may ask are the API's (golden rule 9).
 */
export const ticketMigrationParams = z.object({ productId: uuid, migrationId: uuid });
export const startTicketMigrationBody = z
  .object({
    toVersion: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
    statusMapping: z.array(z.object({ fromStatusId: uuid, toStatusId: uuid }).strict()).max(1000),
  })
  .strict();
