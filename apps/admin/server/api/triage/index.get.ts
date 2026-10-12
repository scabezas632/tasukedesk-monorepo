/** ADR-0018: whether the organization has a triage team, whether this agent works the queue and how many tickets wait (members only). The API decides. */
export default defineEventHandler((event) => callApi(event, (client, options) => client.triageSummary(options)));
