/** ADR-0124 §1: the organization's linked products (team, project, comment mode), for its administrator's «Linear» page. Read only. */
export default defineEventHandler((event) => callApi(event, (client, options) => client.linearProductLinksList(options)));
