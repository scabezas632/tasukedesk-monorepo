/**
 * The widget appearance of the organization (`GET /v1/installation/widget-appearance`, ADR-0107 §22): its own options and the result over the Tasuke defaults, for
 * «Apariencia del widget». It works in single and hosted mode alike; who may read it is the API's to decide.
 */
export default defineEventHandler((event) => callApi(event, (client, options) => client.organizationWidgetAppearanceRead(options)));
