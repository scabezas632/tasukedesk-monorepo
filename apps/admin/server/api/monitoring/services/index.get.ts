/** ADR-0173 §7: the services of the monitoring, each with the components it affects; the API decides who may read them. */
export default defineEventHandler((event) => callApi(event, (client, options) => client.monitoredServicesList(options)));
