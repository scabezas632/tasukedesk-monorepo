/** Annuls the certificate of somebody, for good and with a reason (`POST /v1/knowledge/certificates/{id}/annulment`, ADR-0170 §7). */
export default defineEventHandler(async (event) => {
  const { id } = parseShape(certificateParams, getRouterParams(event));
  const body = parseShape(annulCertificateBody, await readBody(event));
  return callApi(event, (client, options) => client.certificatesAnnul(id, body, options));
});
