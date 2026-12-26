/** ADR-0173 §2: the open bulletins, the drafts and how many are closed; the API decides who may read them. */
export default defineEventHandler((event) => callApi(event, (client, options) => client.bulletinsBoard(options)));
