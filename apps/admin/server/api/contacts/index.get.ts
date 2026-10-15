/** A page of the contacts directory (ADR-0057): ids and paging only, never a text (a search is `POST /api/contacts/search`). The API decides which contacts and whether with their e-mail. */
export default defineEventHandler((event) => {
  const query = parseShape(contactListQuery, getQuery(event));
  return callApi(event, (client, options) => client.contactDirectoryList(query, options));
});
