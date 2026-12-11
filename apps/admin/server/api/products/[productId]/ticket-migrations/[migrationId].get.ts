/** One pass of tickets: its state, its totals and the tickets that could not pass (ADR-0142 section 8). */
export default defineEventHandler((event) => {
  const { productId, migrationId } = parseShape(ticketMigrationParams, getRouterParams(event));
  return callApi(event, (client, options) => client.ticketMigrationsRead(productId, migrationId, options));
});
