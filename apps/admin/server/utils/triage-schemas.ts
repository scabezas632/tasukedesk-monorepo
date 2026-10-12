import { z } from 'zod';
import { uuid } from './schemas';

/** `GET /api/triage/tickets`: a page of the triage queue (ADR-0018). The queue has no filters: only the size of a page and the cursor the previous one answered. */
export const triageListQuery = z
  .object({
    limit: z.coerce.number().int().min(1).max(100).optional(),
    cursor: z.string().min(1).max(200).optional(),
  })
  .strict();

/** `POST /api/triage/tickets/:id/classification`: the product the ticket goes to and the version of the ticket the agent read. Which products take tickets is the API's. */
export const classificationBody = z.object({ productId: uuid, expectedVersion: z.number().int().min(0).optional() }).strict();
