/** ADR-0170 §8, §9: the products the agent has in Dojo and what they may do in each (`GET /v1/knowledge/products`); never the ones of Desk, which need a role there. */
export default defineEventHandler((event) => callApi(event, (client, options) => client.knowledgeProductsList(options)));
