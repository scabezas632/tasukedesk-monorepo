/** The quick replies of one owner for its configuration page (`GET /v1/canned-responses/managed`, ADR-0080 §9): a product's, a team's or the agent's own. */
export default defineEventHandler(async (event) => {
  const { productId, scope, teamId, includeArchived } = parseShape(cannedResponseManagedQuery, getQuery(event));
  return callApi(event, (client, options) =>
    client.cannedResponsesManaged({ productId, scope, ...(teamId === undefined ? {} : { teamId }), ...(includeArchived === undefined ? {} : { includeArchived }) }, options),
  );
});
