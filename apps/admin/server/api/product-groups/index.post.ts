/** Creates a product group with its name (ADR-0116 §1). Only the shape is checked here; who may create one and whether the name is valid are the API's to say. */
export default defineEventHandler(async (event) => {
  const body = parseShape(nameBody, await readBody(event));
  return callApi(event, (client, options) => client.productGroupsCreate(body, options));
});
