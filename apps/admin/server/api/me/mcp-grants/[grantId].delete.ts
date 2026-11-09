/** ADR-0103 §7: revokes one of the agent's own grants at once, `DELETE /v1/me/mcp-grants/{grantId}`; 404 for anything that is no live grant of theirs. */
export default defineEventHandler(async (event) => {
  const { grantId } = parseShape(mcpGrantParams, getRouterParams(event));
  await callApi(event, (client, options) => client.ownMcpGrantsRevoke(grantId, options));
  return noContent(event);
});
