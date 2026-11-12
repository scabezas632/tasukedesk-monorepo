/**
 * The organization's administrator replaces its own widget options (`PUT /v1/installation/widget-appearance`, ADR-0107 §20, §22); an option left out is the Tasuke
 * default. The API checks the contrast of its resolved pairs and of every product that inherits them: a 422 `WIDGET_APPEARANCE_BREAKS_PRODUCTS` comes back with
 * its `products` (id, name and violations), a `WIDGET_APPEARANCE_CONTRAST_INSUFFICIENT` with its `violations`, and nothing is saved. Answers the new view.
 */
export default defineEventHandler(async (event) => {
  const body = parseShape(widgetAppearanceBody, await readBody(event));
  return callApi(event, (client, options) => client.organizationWidgetAppearanceConfigure(body, options));
});
