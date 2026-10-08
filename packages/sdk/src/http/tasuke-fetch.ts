// Mutator of the orval `fetch` client (ADR-0013): every generated endpoint function calls it. It adds
// authentication, turns failures into typed errors and returns the parsed body of successful answers.
import { TasukeNetworkError, toApiError } from '../errors.js';
import { API_KEY_HEADER, currentClient, PRODUCT_KEY_HEADER } from './client-context.js';

const UNREADABLE_BODY_MESSAGE = 'The response from Tasuke Desk could not be read';

const isAbort = (error: unknown): boolean =>
  error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError');

export const tasukeFetch = async <T>(path: string, options: RequestInit = {}): Promise<T> => {
  const client = currentClient(); // synchronous on purpose, see client-context.ts

  const headers = new Headers(options.headers);
  if (client.auth.type === 'bearer') {
    headers.set('Authorization', `Bearer ${await client.auth.getToken()}`);
    if (client.productKey !== undefined && !headers.has(PRODUCT_KEY_HEADER)) headers.set(PRODUCT_KEY_HEADER, client.productKey); // the call's own header is the more specific
  } else if (client.auth.type === 'apiKey') {
    headers.set(API_KEY_HEADER, client.auth.key);
  }

  let response: Response;
  try {
    response = await client.fetch(`${client.baseUrl.replace(/\/+$/, '')}${path}`, { ...options, headers });
  } catch (error) {
    if (isAbort(error)) throw error; // the caller cancelled: not a network failure
    throw new TasukeNetworkError(error);
  }

  if (!response.ok) throw await toApiError(response);

  let text: string;
  try {
    text = await response.text();
  } catch (error) {
    if (isAbort(error)) throw error;
    throw new TasukeNetworkError(error, UNREADABLE_BODY_MESSAGE, response.status); // the stream broke before the body was complete
  }
  if (text === '') return undefined as T; // 204/205 or an empty body
  if (!(response.headers.get('content-type') ?? '').toLowerCase().includes('json')) return text as T;
  try {
    return JSON.parse(text) as T;
  } catch {
    // The parser's message echoes part of the body, which may hold personal data: do not keep it as cause.
    throw new TasukeNetworkError(new Error('Response body is not valid JSON'), UNREADABLE_BODY_MESSAGE, response.status);
  }
};
