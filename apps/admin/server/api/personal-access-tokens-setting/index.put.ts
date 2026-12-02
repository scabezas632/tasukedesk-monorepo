import { z } from 'zod';

const settingBody = z.object({ enabled: z.boolean() }).strict();

/** ADR-0131 §4: the organization's administrator turns personal access tokens on or off. Off stops every token; on revives the ones not revoked or expired. The API decides who may and audits it. */
export default defineEventHandler(async (event) => {
  const body = parseShape(settingBody, await readBody(event));
  return callApi(event, (client, options) => client.personalAccessTokensSettingConfigure(body, options));
});
