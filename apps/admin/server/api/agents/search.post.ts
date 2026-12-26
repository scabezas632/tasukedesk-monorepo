import { z } from 'zod';

const search = z
  .object({ q: z.string().trim().normalize('NFC').min(1).max(100).optional(), application: z.enum(['DESK', 'KNOWLEDGE', 'BULLETINS']).optional(), productId: z.uuid().optional(), limit: z.number().int().min(1).max(100).optional(), cursor: z.string().min(1).max(200).optional() })
  .strict();

/**
 * A search of the people of the organization («Personas»). It reads and writes nothing, yet it is a POST: the text is a person's name and stays in the body, out of every
 * address, log and history (docs/04). Nothing here logs it, and a refusal never repeats it (`validationProblem`).
 */
export default defineEventHandler(async (event) => {
  const body = parseShape(search, await readBody(event));
  return callApi(event, (client, options) => client.agentsSearch(body, options));
});
