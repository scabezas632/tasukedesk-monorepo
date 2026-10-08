const PAGE = 100;
const page = (cursor: string | undefined): { limit: number; cursor?: string } => (cursor === undefined ? { limit: PAGE } : { limit: PAGE, cursor });

/** The registry of companies (ADR-0038: any agent with a role reads it, and so does a platform admin), every page, as one list. A failed page fails the read: half a registry is a wrong one. */
export default defineEventHandler((event) => callApi(event, async (client, options) => ({ items: await collectPages((cursor) => client.companiesList(page(cursor), options)) })));
