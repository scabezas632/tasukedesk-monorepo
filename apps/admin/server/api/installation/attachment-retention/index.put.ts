import { z } from 'zod';

/** The values and the count the administrator confirmed, and nothing else: who may save (TENANT_ADMIN) and the range of days are the API's decision (golden rule 9). */
const configureAttachmentRetentionBody = z
  .object({ days: z.number().int(), startsFrom: z.enum(['TICKET_RESOLVED', 'UPLOADED']), confirmedCount: z.number().int().min(0) })
  .strict();

/** ADR-0072 §5, §10: saves the organization's attachment retention; from the first save the expiry deletes. The API audits it with the confirmed count. */
export default defineEventHandler(async (event) => {
  refuseOnHostedPanel(event);
  const body = parseShape(configureAttachmentRetentionBody, await readBody(event));
  return callApi(event, (client, options) => client.installationSettingsConfigureAttachmentRetention(body, options));
});
