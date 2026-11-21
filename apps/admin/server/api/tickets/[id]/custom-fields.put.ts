/**
 * An agent of the product changes the custom field values of a ticket (`PUT /v1/tickets/{id}/custom-fields`, ADR-0118 §10): values by key, `null` clears one. The API
 * validates every value and answers the ticket's values after the change; a refusal names the keys (`customFieldErrors`).
 */
export default defineEventHandler(async (event) => {
  const { id } = parseShape(ticketParams, getRouterParams(event));
  const body = parseShape(ticketCustomFieldsBody, await readBody(event));
  return callApi(event, (client, options) => client.ticketsChangeCustomFields(id, body, options));
});
