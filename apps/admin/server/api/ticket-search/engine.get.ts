/** ADR-0082 §2: the engine the organization searches tickets with and the state of Atlas Search where its tickets live. Both install modes; the API decides who may read it. */
export default defineEventHandler((event) => callApi(event, (client, options) => client.ticketSearchEngineRead(options)));
