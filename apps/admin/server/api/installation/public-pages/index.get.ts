/** The public pages of the organization (`GET /v1/installation/public-pages`, ADR-0163 §4), for the «Páginas públicas» page. Who may read it is the API's to decide. */
export default defineEventHandler((event) => {
  return callApi(event, (client, options) => client.organizationPublicPagesRead(options));
});
