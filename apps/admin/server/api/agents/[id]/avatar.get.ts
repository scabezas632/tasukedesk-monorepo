/** How long a browser keeps an image: a year, since its address names its version and a new image gets a new one (ADR-0102 §2.5). */
const ONE_YEAR_SECONDS = 365 * 24 * 60 * 60;

/**
 * ADR-0102 §2.5: an agent's image, through the API with the session of the agent asking (same organization only, the API decides), never a presigned address. The
 * address names the size and the version, so the answer is cached privately for long; it is always WebP and never sniffed.
 */
export default defineEventHandler(async (event) => {
  const { id } = parseShape(agentAvatarParams, getRouterParams(event));
  const { size, v } = parseShape(agentAvatarQuery, getQuery(event));
  const image = await callApi(event, (client, options) => client.agentAvatarsGet(id, { size, v }, options));
  const bytes = new Uint8Array(await image.arrayBuffer());
  setResponseHeader(event, 'content-type', 'image/webp');
  setResponseHeader(event, 'x-content-type-options', 'nosniff');
  setResponseHeader(event, 'cache-control', `private, max-age=${String(ONE_YEAR_SECONDS)}, immutable`);
  return bytes;
});
