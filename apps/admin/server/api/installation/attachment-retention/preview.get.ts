import { z } from 'zod';

/** The shape of the values to count; their range (7 to 3650 days) is the API's to refuse, with its own problem (422 INVALID_ATTACHMENT_RETENTION_DATA). */
const retentionPreviewQuery = z.object({ days: z.coerce.number().int(), startsFrom: z.enum(['TICKET_RESOLVED', 'UPLOADED']) }).strict();

/** ADR-0072 §6, §10: how many files, and bytes, the next run would delete with these values; what the panel shows before a save and the number the administrator confirms. */
export default defineEventHandler((event) => {
  refuseOnHostedPanel(event);
  const { days, startsFrom } = parseShape(retentionPreviewQuery, getQuery(event));
  return callApi(event, (client, options) => client.installationSettingsAttachmentRetentionPreview({ days, startsFrom }, options));
});
