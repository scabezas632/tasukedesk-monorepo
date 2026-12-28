/** ADR-0173 §8: how a page looks, on or not, in a tab of its own: the HTML of the API, in the language of the browser as whoever has the link will see it. */
export default defineEventHandler(async (event) => {
  const { page } = parseShape(statusPageParams, getRouterParams(event));
  const language = getRequestHeader(event, 'accept-language');
  const html = await callApi(event, (client, options) =>
    client.statusPagesPreview(page, { ...options, headers: { ...options.headers, ...(language === undefined ? {} : { 'Accept-Language': language }) } }),
  );
  return pagePreview(event, html);
});
