// Mutator of the orval `fetch` client (ADR-0013): every generated endpoint function calls it. It adds
// authentication, turns failures into typed errors and returns the parsed body of successful answers.
import { TasukeNetworkError, toApiError } from '../errors.js';
import { API_KEY_HEADER, currentClient, GROUP_KEY_HEADER, PRODUCT_KEY_HEADER } from './client-context.js';

const UNREADABLE_BODY_MESSAGE = 'The response from Tasuke Desk could not be read';

const isAbort = (error: unknown): boolean =>
  error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError');

/**
 * `encodeURIComponent` leaves "." and ".." as they are, and a client that normalizes the URL (every browser, many proxies) would turn `/v1/agents/../products` into `/v1/products`.
 * A path parameter that is exactly one of them is refused before any request; the message does not repeat the value. The generated routes are built by orval with every parameter
 * encoded (`path-encoding.spec.ts`), so any dot segment in what reaches here came from a parameter.
 */
function assertNoDotSegments(path: string): void {
  const route = path.split('?')[0] ?? path;
  if (route.split('/').some((segment) => segment === '.' || segment === '..')) throw new TypeError('A path parameter is a dot segment, which would leave the route');
}

/**
 * The response of a call, authenticated and checked: a failure is a `TasukeApiError` (or a `TasukeNetworkError`), a success is handed back unread. What
 * `tasukeFetch` parses, and what a caller that streams a body through (a download) reads by itself.
 */
export const tasukeResponse = async (path: string, options: RequestInit = {}): Promise<Response> => {
  const client = currentClient(); // synchronous on purpose, see client-context.ts
  assertNoDotSegments(path);

  const headers = new Headers(options.headers);
  const { auth } = client;
  switch (auth.type) {
    case 'bearer': {
      headers.set('Authorization', `Bearer ${await auth.getToken()}`);
      // ADR-0116 §2: the client's key, product or group, unless the call names a product or a group of its own (the call's header is the more specific);
      // the two keys never travel together.
      const namesItsOwn = headers.has(PRODUCT_KEY_HEADER) || headers.has(GROUP_KEY_HEADER);
      if (!namesItsOwn && client.productKey !== undefined) headers.set(PRODUCT_KEY_HEADER, client.productKey);
      if (!namesItsOwn && client.groupKey !== undefined) headers.set(GROUP_KEY_HEADER, client.groupKey);
      break;
    }
    case 'apiKey':
      headers.set(API_KEY_HEADER, auth.key);
      break;
    case 'none':
      break; // the session calls (open, refresh, revoke) carry their own credential in the body: no header is added
  }

  let response: Response;
  try {
    response = await client.fetch(`${client.baseUrl.replace(/\/+$/, '')}${path}`, { ...options, headers });
  } catch (error) {
    if (isAbort(error)) throw error; // the caller cancelled: not a network failure
    throw new TasukeNetworkError(error);
  }

  if (!response.ok) throw await toApiError(response);
  return response;
};

/**
 * The operations whose answer is a file (ADR-0049: `GET /v1/tickets/{id}/attachments/{attachmentId}`, `attachmentsDownload`; ADR-0080 §7: a quick reply's own file,
 * `cannedResponsesDownloadAttachment`; ADR-0087 §5: a signature image; ADR-0102 §2.5: an agent's image, `agentAvatarsGet`; ADR-0107 §21: a widget logo; ADR-0170 §1: an image of an
 * article): their body is read as a `Blob`, whatever its type, so the bytes come back intact. Every other operation keeps the rule it always had: JSON parsed, anything else as text.
 */
const BINARY_OPERATIONS: ReadonlyArray<{ readonly method: string; readonly path: RegExp }> = [
  { method: 'GET', path: /^\/v1\/tickets\/[^/?#]+\/attachments\/[^/?#]+(?:\?.*)?$/ },
  // ADR-0110 §5: a file of the conversation of an internal request, for a reader of the origin ticket (`internalRequestsAttachment`).
  { method: 'GET', path: /^\/v1\/tickets\/[^/?#]+\/dependencies\/[^/?#]+\/attachments\/[^/?#]+(?:\?.*)?$/ },
  // ADR-0080 §7: the own file of a quick reply (`cannedResponsesDownloadAttachment`).
  { method: 'GET', path: /^\/v1\/canned-responses\/[^/?#]+\/attachments\/[^/?#]+(?:\?.*)?$/ },
  // ADR-0087 §5: an image of the product's signature (`signatureAttachmentsDownload`).
  { method: 'GET', path: /^\/v1\/products\/[^/?#]+\/reply-settings\/signature-attachments\/[^/?#]+(?:\?.*)?$/ },
  // ADR-0102 §2.5: the image of an agent (`agentAvatarsGet`).
  { method: 'GET', path: /^\/v1\/agents\/[^/?#]+\/avatar(?:\?.*)?$/ },
  // ADR-0107 §21, ADR-0116 §5: a widget logo of a product, a product group or the organization, for the panel's preview (`productWidgetLogosRead`,
  // `productGroupWidgetLogosRead`, `organizationWidgetAppearanceReadLogo`); ADR-0163 §4: a logo of the brand (`productBrandReadLogo`, `organizationBrandReadLogo`)
  // or of the public pages (`productPublicPagesReadLogo`, `organizationPublicPagesReadLogo`).
  { method: 'GET', path: /^\/v1\/(?:products\/[^/?#]+|product-groups\/[^/?#]+|installation)\/(?:widget-appearance|brand|public-pages)\/logos\/[^/?#]+(?:\?.*)?$/ },
  // The same logo at its public address (`publicWidgetLogoRead`), which a page shows without asking the SDK; ADR-0185 §4: an image of Tasu (`tasuImageRead`), the same way.
  { method: 'GET', path: /^\/v1\/widget\/(?:logos|tasu)\/[^/?#]+\/[^/?#]+(?:\?.*)?$/ },
  // ADR-0170 §1: an image of an article of Dojo (`articleImagesRead`).
  { method: 'GET', path: /^\/v1\/knowledge\/products\/[^/?#]+\/images\/[^/?#]+(?:\?.*)?$/ },
  // ADR-0170 §4: the same image, for the customer who reads the article (`customerArticlesImage`); ADR-0182 §2: the one of a course they read (`customerAcademyCourseImage`).
  { method: 'GET', path: /^\/v1\/me\/(?:articles|courses)\/[^/?#]+\/images\/[^/?#]+(?:\?.*)?$/ },
  // ADR-0191 §3: the file with the data of a person (`disclosuresDownload`).
  { method: 'GET', path: /^\/v1\/privacy\/requests\/[^/?#]+\/file(?:\?.*)?$/ },
];

const answersAFile = (path: string, method: string | undefined): boolean => BINARY_OPERATIONS.some((operation) => operation.method === (method ?? 'GET').toUpperCase() && operation.path.test(path));

export const tasukeFetch = async <T>(path: string, options: RequestInit = {}): Promise<T> => {
  const response = await tasukeResponse(path, options);
  const contentType = (response.headers.get('content-type') ?? '').toLowerCase();
  if (answersAFile(path, options.method) && response.status !== 204 && response.status !== 205) {
    try {
      return (await response.blob()) as T;
    } catch (error) {
      if (isAbort(error)) throw error;
      throw new TasukeNetworkError(error, UNREADABLE_BODY_MESSAGE, response.status);
    }
  }

  let text: string;
  try {
    text = await response.text();
  } catch (error) {
    if (isAbort(error)) throw error;
    throw new TasukeNetworkError(error, UNREADABLE_BODY_MESSAGE, response.status); // the stream broke before the body was complete
  }
  if (text === '') return undefined as T; // 204/205 or an empty body
  if (!contentType.includes('json')) return text as T;
  try {
    return JSON.parse(text) as T;
  } catch {
    // The parser's message echoes part of the body, which may hold personal data: do not keep it as cause.
    throw new TasukeNetworkError(new Error('Response body is not valid JSON'), UNREADABLE_BODY_MESSAGE, response.status);
  }
};
