import { z } from 'zod';

/** What Linear sent back to the callback page of the panel: passed on to the API, which consumes the attempt. Never logged. */
const completeLinearConnectionBody = z.object({ state: z.string().min(1).max(512), code: z.string().min(1).max(2048) }).strict();

/** ADR-0124 §1: finishes connecting the workspace with what Linear sent back (`state`, `code`); the API keeps the tokens sealed and answers the connection. */
export default defineEventHandler(async (event) => {
  const body = parseShape(completeLinearConnectionBody, await readBody(event));
  return callApi(event, (client, options) => client.linearConnectionComplete(body, options));
});
