/** It runs nothing, sends nothing and no page holds it. Its logo may be at the address for the customers, another origin than the panel's. */
const POLICY = ["default-src 'none'", 'img-src https: http:', "style-src 'unsafe-inline'", "form-action 'none'", "frame-ancestors 'none'", "base-uri 'none'", 'sandbox'].join('; ');

/** ADR-0173 §8: how a page looks, on or not, in a tab of its own: the HTML of the API, in the language of the browser as whoever has the link will see it. */
export default defineEventHandler(async (event) => {
  const { page } = parseShape(statusPageParams, getRouterParams(event));
  const language = getRequestHeader(event, 'accept-language');
  const html = await callApi(event, (client, options) =>
    client.statusPagesPreview(page, { ...options, headers: { ...options.headers, ...(language === undefined ? {} : { 'Accept-Language': language }) } }),
  );
  setResponseHeaders(event, { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': POLICY, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff' });
  return html;
});
