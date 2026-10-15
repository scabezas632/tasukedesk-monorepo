/**
 * Creates a product (ADR-0017): its name, its immutable prefix (ADR-0018), the time zone of its SLA calendar (ADR-0058 §8) and whether the creator becomes its PRODUCT_ADMIN and a member of its seeded help desk (ADR-0030 §4). Only the
 * shape is checked here; who may create one (the organization administrator) and whether the prefix is free are the API's to say.
 */
export default defineEventHandler(async (event) => {
  const body = parseShape(createProductBody, await readBody(event));
  return callApi(event, (client, options) => client.productsCreate(body, options));
});
