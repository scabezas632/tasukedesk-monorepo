/**
 * Starts the pass of the tickets to the current version with the destination chosen for each status that needs one. A 409 CONCURRENT_MODIFICATION (the version is no longer the current one), a 409
 * TICKET_MIGRATION_IN_PROGRESS and the 422 refusals of the mapping go back as the API said them: the panel shows the reason, it never decides it.
 */
export default defineEventHandler(async (event) => {
  const { productId } = parseShape(productParams, getRouterParams(event));
  const body = parseShape(startTicketMigrationBody, await readBody(event));
  return callApi(event, (client, options) => client.ticketMigrationsStart(productId, body, options));
});
