/** ADR-0173 §3: the components of Shirase, their groups, where each is seen and the widgets of the organization; the API decides who may read them. */
export default defineEventHandler((event) => callApi(event, (client, options) => client.serviceComponentsList(options)));
