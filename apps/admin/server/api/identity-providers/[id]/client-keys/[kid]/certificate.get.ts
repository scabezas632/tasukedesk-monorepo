/**
 * The self-signed certificate of a client key, PEM (for a provider that asks for an uploaded certificate, such as Entra ID; docs/09). A public document: the browser downloads it as
 * `<kid>.pem` (the `kid` is base64url, so the file name needs no escaping).
 */
export default defineEventHandler(async (event) => {
  const { id, kid } = parseShape(clientKeyParams, getRouterParams(event));
  const pem = await callApi(event, (client, options) => client.identityProvidersCertificate(id, kid, options));
  setResponseHeader(event, 'content-type', 'application/x-pem-file');
  setResponseHeader(event, 'content-disposition', `attachment; filename="${kid}.pem"`);
  return pem;
});
