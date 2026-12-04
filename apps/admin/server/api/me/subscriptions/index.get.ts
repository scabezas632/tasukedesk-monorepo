/** ADR-0140 §1: the contacts and companies the agent follows, with each one's name as this agent may read it (`null` once they no longer can). */
export default defineEventHandler((event) => callApi(event, (client, options) => client.mySubscriptionsList(options)));
