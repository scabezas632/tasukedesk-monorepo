/** «Volver a heredar» (ADR-0118 §4, §9): the topic stops fixing the field's rule (`DELETE /v1/products/{productId}/topics/{topicId}/field-rules/{fieldId}`), so the nearest ancestor's, else the default, applies. */
export default defineEventHandler(async (event) => {
  const { productId, topicId, fieldId } = parseShape(topicFieldRuleParams, getRouterParams(event));
  await callApi(event, (client, options) => client.customFieldsClearFieldRule(productId, topicId, fieldId, options));
  return noContent(event);
});
