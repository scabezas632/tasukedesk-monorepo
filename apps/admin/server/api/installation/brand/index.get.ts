/** The brand of the organization (`GET /v1/installation/brand`, ADR-0163 §4), for the «Marca» page. Who may read it is the API's to decide. */
export default defineEventHandler((event) => {
  return callApi(event, (client, options) => client.organizationBrandRead(options));
});
