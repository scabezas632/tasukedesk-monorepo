/** The PRODUCT_ADMIN fixes the rule of a field on a topic (`PUT /v1/products/{productId}/topics/{topicId}/field-rules/{fieldId}`, ADR-0118 §4); its subtopics inherit it. */
export default defineEventHandler(async (event) => {
  const { productId, topicId, fieldId } = parseShape(topicFieldRuleParams, getRouterParams(event));
  const body = parseShape(topicFieldRuleBody, await readBody(event));
  await callApi(event, (client, options) => client.customFieldsSetFieldRule(productId, topicId, fieldId, body, options));
  return noContent(event);
});
