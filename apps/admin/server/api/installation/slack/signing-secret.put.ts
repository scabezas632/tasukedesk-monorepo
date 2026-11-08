import { z } from 'zod';

/** The signing secret as pasted, and nothing else. Its shape (hexadecimal, 32 to 128 characters) is the API's to check: a refusal names the field only. */
const setSlackSigningSecretBody = z.object({ signingSecret: z.string().min(1).max(255) }).strict();

/** ADR-0077 §5: saves the signing secret of the connected Slack app, sealed by the API. Write-only: nothing answers it back. */
export default defineEventHandler(async (event) => {
  refuseOnHostedPanel(event);
  const body = parseShape(setSlackSigningSecretBody, await readBody(event));
  await callApi(event, (client, options) => client.slackAppSigningSecret(body, options));
  return noContent(event);
});
