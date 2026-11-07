/** ADR-0102 §2.6: the agent removes their image and goes back to their initials. */
export default defineEventHandler(async (event) => {
  await callApi(event, (client, options) => client.profileRemoveAvatar(options));
  return noContent(event);
});
