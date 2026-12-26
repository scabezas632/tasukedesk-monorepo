/** The companies a bulletin may be for, by their name (ADR-0173 §2), every page: who only publishes does not read the registry. A failed page fails the read. */
export default defineEventHandler((event) =>
  callApi(event, async (client, options) => ({ items: await collectPages((cursor) => client.bulletinsCompanies({ limit: 100, ...(cursor === undefined ? {} : { cursor }) }, options)) })),
);
