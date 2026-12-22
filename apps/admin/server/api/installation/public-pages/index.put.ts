/** Replaces the options of the public pages of the organization (`PUT /v1/installation/public-pages`, ADR-0163 §4, §5): the design, the rating and the texts; an option left out inherits. Contrast is never a refusal (ADR-0119). Answers the new view. */
export default defineEventHandler(async (event) => {
  const body = parseShape(publicPagesBody, await readBody(event));
  return callApi(event, (client, options) => client.organizationPublicPagesConfigure(body, options));
});
