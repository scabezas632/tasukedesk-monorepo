/** ADR-0116 §1: how the group verifies its customers, the same request as a product's (ADR-0023, ADR-0044); its issuer is unique among products and groups, which the API decides. */
export default defineEventHandler(async (event) => {
  const { groupId } = parseShape(productGroupParams, getRouterParams(event));
  const body = parseShape(customerIdentityBody, await readBody(event));
  await callApi(event, (client, options) => client.productGroupsConfigureCustomerIdentity(groupId, body, options));
  return noContent(event);
});
