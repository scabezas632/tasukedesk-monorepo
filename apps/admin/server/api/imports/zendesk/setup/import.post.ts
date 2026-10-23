import type { H3Event } from 'h3';

const tooLarge = () => createError({ statusCode: 413, data: { code: 'ZENDESK_MAPPING_TOO_LARGE' } });

/** The body as text, read up to the cap: a declared length over it is refused before reading, and a body sent in chunks (no length) once the cap is read. */
async function bodyWithin(event: H3Event, cap: number): Promise<string> {
  const declared = getRequestHeader(event, 'content-length');
  if (declared !== undefined && !(Number(declared) <= cap)) throw tooLarge();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of event.node.req) {
    const bytes = typeof chunk === 'string' ? new TextEncoder().encode(chunk) : (chunk as Uint8Array);
    size += bytes.byteLength;
    if (size > cap) throw tooLarge(); // nothing more is read or kept
    chunks.push(bytes);
  }
  return Buffer.concat(chunks).toString('utf8');
}

/**
 * ADR-0079 §3: imports a mapping file of the `import zendesk` command, the body as it is (the browser reads the file and sends its JSON). The cap holds on the bytes read (a
 * declared length over it is refused before reading); the API checks the mapping as it checks a save.
 */
export default defineEventHandler(async (event) => {
  noStore(event);
  const text = await bodyWithin(event, MAX_ZENDESK_MAPPING_BYTES);
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw createError({ statusCode: 400, data: { code: 'ZENDESK_MAPPING_UNREADABLE' } });
  }
  const mapping = parseShape(zendeskMappingBody, json);
  return callApi(event, (client, options) => client.zendeskImportImportSetup(mapping, options));
});
