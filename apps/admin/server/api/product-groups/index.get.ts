/** ADR-0116 §1: the product groups of the organization, each with its products and how many aliases it offers, for its administrator; the API decides who may read them. */
export default defineEventHandler((event) => callApi(event, (client, options) => client.productGroupsList(options)));
