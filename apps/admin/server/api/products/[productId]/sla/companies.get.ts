const PAGE = 100;
const page = (cursor: string | undefined): { limit: number; cursor?: string } => (cursor === undefined ? { limit: PAGE } : { limit: PAGE, cursor });

/**
 * The companies assigned an SLA policy of the product (`GET /v1/products/{productId}/sla/companies`, ADR-0060 §6), every page as one list: the «Empresas» tab joins them to the registry,
 * which it reads whole too. A failed page fails the read: half the assignments would show a company on the default policy that has another.
 */
export default defineEventHandler((event) => {
  const { productId } = parseShape(productParams, getRouterParams(event));
  return callApi(event, async (client, options) => ({ items: await collectPages((cursor) => client.slaPoliciesCompanies(productId, page(cursor), options)) }));
});
