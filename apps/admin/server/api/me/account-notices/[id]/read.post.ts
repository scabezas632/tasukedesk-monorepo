/** One account notice read (idempotent). */
export default defineEventHandler(async (event) => {
  const { id } = parseShape(accountNoticeParams, getRouterParams(event));
  await callApi(event, (client, options) => client.myAccountNoticesMarkRead(id, options));
  return noContent(event);
});
