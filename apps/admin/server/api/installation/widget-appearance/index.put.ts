/**
 * The organization's administrator replaces its own widget options (`PUT /v1/installation/widget-appearance`, ADR-0107 §20, §22); an option left out is the Tasuke
 * default. The API saves it whatever the contrast (ADR-0119) and answers the new view: its own pairs below the contrast as `contrastWarnings`, and every product
 * or group that inherits it below the contrast (id, name and warnings) as `productContrastWarnings`.
 */
export default defineEventHandler(async (event) => {
  const body = parseShape(widgetAppearanceBody, await readBody(event));
  return callApi(event, (client, options) => client.organizationWidgetAppearanceConfigure(body, options));
});
