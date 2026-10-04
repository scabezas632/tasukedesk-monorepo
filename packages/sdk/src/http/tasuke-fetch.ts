// Mutator of the orval `fetch` client (ADR-0013): every generated endpoint function calls it. It adds
// authentication, turns failures into typed errors and returns the parsed body of successful answers.
import { TasukeNetworkError, toApiError } from '../errors.js';
import { API_KEY_HEADER, currentClient } from './client-context.js';

const isAbort = (error: unknown): boolean =>
  error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError');

export const tasukeFetch = async <T>(path: string, options: RequestInit = {}): Promise<T> => {
  const client = currentClient(); // synchronous on purpose, see client-context.ts

  const headers = new Headers(options.headers);
  if (client.auth.type === 'bearer') {
    headers.set('Authorization', `Bearer ${await client.auth.getToken()}`);
  } else {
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

  const text = await response.text();
  if (text === '') return undefined as T;
  return (response.headers.get('content-type') ?? '').toLowerCase().includes('json')
    ? (JSON.parse(text) as T)
    : (text as T);
};
