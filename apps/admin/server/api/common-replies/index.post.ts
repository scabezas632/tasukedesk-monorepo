/**
 * «Responder a los relacionados» (ADR-0076 §3, §4): one text for the tickets the agent chose in a group, sent by the API as one reply per ticket. The API decides who may send it and
 * which tickets take it, and answers the id to follow its progress.
 */
export default defineEventHandler(async (event) => {
  const body = parseShape(commonReplyBody, await readBody(event));
  return callApi(event, (client, options) => client.commonRepliesSend(body, options));
});
