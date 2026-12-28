/** ADR-0173 §8: the public status pages of the organization, on or not; the API decides who may read them. */
export default defineEventHandler((event) => callApi(event, (client, options) => client.statusPagesRead(options)));
