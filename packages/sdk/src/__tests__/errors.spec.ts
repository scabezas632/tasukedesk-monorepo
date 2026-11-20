import { describe, expect, it } from 'vitest';
import { customFieldErrorsOf, TasukeApiError, TasukeNetworkError, toApiError, widgetContrastBreaksOf, widgetContrastViolationsOf } from '../errors.js';

const problemResponse = (body: unknown, status: number, contentType = 'application/problem+json') =>
  new Response(typeof body === 'string' ? body : JSON.stringify(body), {
    status,
    headers: { 'content-type': contentType },
  });

describe('toApiError', () => {
  it('parses a full problem with extension members', async () => {
    const error = await toApiError(
      problemResponse(
        {
          type: 'https://desk.example.com/problems/reply-not-allowed',
          title: 'Reply not allowed',
          status: 403,
          detail: 'The actor cannot reply to this ticket',
          instance: '/v1/tickets/t-1/replies',
          code: 'REPLY_NOT_ALLOWED',
          traceId: '4bf92f3577b34da6a3ce929d0e0e4736',
        },
        403,
      ),
    );
    expect(error).toBeInstanceOf(TasukeApiError);
    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe('TasukeApiError');
    expect(error).toMatchObject({
      status: 403,
      code: 'REPLY_NOT_ALLOWED',
      type: 'https://desk.example.com/problems/reply-not-allowed',
      title: 'Reply not allowed',
      detail: 'The actor cannot reply to this ticket',
      instance: '/v1/tickets/t-1/replies',
      traceId: '4bf92f3577b34da6a3ce929d0e0e4736',
      errors: [],
      message: 'The actor cannot reply to this ticket',
    });
  });

  it.each([
    ['whole seconds', '37', 37],
    ['zero', '0', 0],
    ['a value with spaces around it', ' 5 ', 5],
  ])('reads Retry-After as %s', async (_label, header, seconds) => {
    const response = new Response(JSON.stringify({ status: 429, code: 'RATE_LIMITED' }), {
      status: 429,
      headers: { 'content-type': 'application/problem+json', 'retry-after': header },
    });
    expect((await toApiError(response)).retryAfterSeconds).toBe(seconds);
  });

  it.each([['absent', undefined], ['an HTTP date', 'Wed, 21 Oct 2026 07:28:00 GMT'], ['negative', '-3'], ['not a number', 'soon'], ['fractional', '1.5']])(
    'leaves retryAfterSeconds undefined when Retry-After is %s',
    async (_label, header) => {
      const headers: Record<string, string> = { 'content-type': 'application/problem+json' };
      if (header !== undefined) headers['retry-after'] = header;
      const error = await toApiError(new Response(JSON.stringify({ status: 429 }), { status: 429, headers }));
      expect(error.retryAfterSeconds).toBeUndefined();
    },
  );

  // F30: a server (or an intermediary) can say anything; the client keeps what makes sense to wait for.
  it.each([
    ['a day', '86400', 86_400],
    ['more than a day', '86401', 86_400],
    ['an absurd number', '99999999999999999999', 86_400],
  ])('bounds Retry-After to a day: %s', async (_label, header, seconds) => {
    const response = new Response(JSON.stringify({ status: 429 }), { status: 429, headers: { 'content-type': 'application/problem+json', 'retry-after': header } });
    expect((await toApiError(response)).retryAfterSeconds).toBe(seconds);
  });

  it.each([['Infinity'], ['1e3'], ['0x10'], ['+5'], [''], ['5 seconds']])('ignores a Retry-After that is not whole seconds: %j', async (header) => {
    const response = new Response(JSON.stringify({ status: 429 }), { status: 429, headers: { 'content-type': 'application/problem+json', 'retry-after': header } });
    expect((await toApiError(response)).retryAfterSeconds).toBeUndefined();
  });

  it('reads Retry-After from an answer that is not a problem too', async () => {
    const response = new Response('slow down', { status: 503, headers: { 'content-type': 'text/plain', 'retry-after': '10' } });
    expect((await toApiError(response)).retryAfterSeconds).toBe(10);
  });

  it('parses validation problems with field errors', async () => {
    const error = await toApiError(
      problemResponse(
        {
          type: 'https://desk.example.com/problems/validation-failed',
          title: 'Validation failed',
          status: 422,
          detail: 'The request is not valid',
          instance: '/v1/tickets',
          code: 'VALIDATION_FAILED',
          errors: [
            { pointer: '#/profile/color', detail: 'validation.required', code: 'invalid_type' },
            { pointer: '#', detail: 'validation.root' },
            { nonsense: true },
            'not-an-object',
          ],
        },
        422,
      ),
    );
    expect(error.code).toBe('VALIDATION_FAILED');
    expect(error.errors).toEqual([
      { pointer: '#/profile/color', detail: 'validation.required', code: 'invalid_type' },
      { pointer: '#', detail: 'validation.root' },
      { pointer: '#', detail: '' },
    ]);
  });

  it('exposes the field and reason members of a field-scoped refusal', async () => {
    const error = await toApiError(
      problemResponse(
        { type: 't', title: 'Invalid SLA settings', status: 422, detail: 'Invalid SLA settings: calendar (INVALID_HOLIDAY)', code: 'INVALID_SLA_SETTINGS', field: 'calendar', reason: 'INVALID_HOLIDAY' },
        422,
      ),
    );
    expect(error).toMatchObject({ code: 'INVALID_SLA_SETTINGS', field: 'calendar', reason: 'INVALID_HOLIDAY' });
  });

  it('ignores field and reason members that are not strings', async () => {
    const error = await toApiError(problemResponse({ type: 't', title: 'x', status: 422, detail: 'x', code: 'C', field: 42, reason: ['A'] }, 422));
    expect(error.field).toBeUndefined();
    expect(error.reason).toBeUndefined();
  });

  it('defaults the members of a problem without extensions', async () => {
    const error = await toApiError(
      problemResponse({ type: 'about:blank', title: 'Not Found', status: 404, detail: 'Not Found.' }, 404),
    );
    expect(error).toMatchObject({
      status: 404,
      code: 'UNKNOWN',
      type: 'about:blank',
      title: 'Not Found',
      instance: undefined,
      traceId: undefined,
      errors: [],
      field: undefined,
      reason: undefined,
    });
  });

  it.each([
    ['an HTML 502 from a proxy', new Response('<html>Bad gateway</html>', { status: 502, headers: { 'content-type': 'text/html' } }), 502],
    ['JSON that is not a problem', new Response('{"message":"x"}', { status: 400, headers: { 'content-type': 'application/json' } }), 400],
    ['invalid JSON with the problem media type', problemResponse('{not json', 500), 500],
    ['a problem media type with a non-object body', problemResponse('[1,2]', 500), 500],
    ['an empty body', new Response(null, { status: 503 }), 503],
  ])('answers code UNKNOWN for %s', async (_, response, status) => {
    const error = await toApiError(response);
    expect(error).toBeInstanceOf(TasukeApiError);
    expect(error.status).toBe(status);
    expect(error.code).toBe('UNKNOWN');
    expect(error.type).toBe('about:blank');
    expect(error.errors).toEqual([]);
    expect(error.message).toBe(`HTTP ${status}`);
  });

  it('accepts a media type with parameters and different case', async () => {
    const error = await toApiError(
      problemResponse({ title: 'T', code: 'X_Y' }, 409, 'Application/Problem+JSON; charset=utf-8'),
    );
    expect(error.code).toBe('X_Y');
  });
});

describe('toApiError body handling', () => {
  /**
   * A response whose body reports what happened to it. `cancelled` means somebody released the stream
   * without reading it (what frees the connection in Node); `pulled` means a reader took the chunk.
   */
  function trackedResponse(status: number, contentType: string, payload: string) {
    const state = { cancelled: false, pulled: false };
    const body = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          state.pulled = true;
          controller.enqueue(new TextEncoder().encode(payload));
          controller.close();
        },
        cancel() {
          state.cancelled = true;
        },
      },
      // highWaterMark 0: pull runs only when a reader asks. The default (1) pulls once at construction, which
      // would make `pulled` true no matter what the code under test does.
      { highWaterMark: 0 },
    );
    return { state, response: new Response(body, { status, headers: { 'content-type': contentType } }) };
  }

  it.each([
    ['an HTML 502 from a proxy', 502, 'text/html', '<html>Bad gateway</html>'],
    ['JSON that is not a problem', 400, 'application/json', '{"message":"x"}'],
  ])('cancels the body of %s without reading it', async (_, status, contentType, payload) => {
    const { response, state } = trackedResponse(status, contentType, payload);
    await new Promise((resolve) => setTimeout(resolve, 0)); // a slow caller: a stream that pulls eagerly would have been read by now
    await toApiError(response);
    // Cancelling is what releases the connection; reading it would buffer an arbitrary proxy page.
    expect(state.cancelled).toBe(true);
    expect(state.pulled).toBe(false);
    expect(response.bodyUsed).toBe(true);
  });

  it('reads a problem body to the end instead of cancelling it', async () => {
    const { response, state } = trackedResponse(409, 'application/problem+json', '{"code":"X"}');
    const error = await toApiError(response);
    expect(error.code).toBe('X');
    expect(state.pulled).toBe(true);
    expect(state.cancelled).toBe(false);
    expect(response.bodyUsed).toBe(true);
  });

  it('does not fail when cancelling an already errored body', async () => {
    const body = new ReadableStream<Uint8Array>({ pull: (controller) => controller.error(new TypeError('terminated')) });
    const error = await toApiError(new Response(body, { status: 502, headers: { 'content-type': 'text/html' } }));
    expect(error).toMatchObject({ status: 502, code: 'UNKNOWN' });
  });
});

describe('TasukeNetworkError', () => {
  it('keeps the cause and is not an API error', () => {
    const cause = new TypeError('fetch failed');
    const error = new TasukeNetworkError(cause);
    expect(error.name).toBe('TasukeNetworkError');
    expect(error.cause).toBe(cause);
    expect(error).not.toBeInstanceOf(TasukeApiError);
  });
});

describe('the extension members of a problem', () => {
  const standard = { type: 'https://desk.example.com/problems/x', title: 'T', status: 422, detail: 'D', instance: '/v1/x' };
  const violation = { theme: 'light', pair: 'edge/surface', ratio: 1.6, required: 3, field: 'colors.light.edge', suggestion: '#8d95a8' };

  it('keeps every member outside the RFC 9457 standard ones, read-only', async () => {
    const error = await toApiError(problemResponse({ ...standard, code: 'WIDGET_APPEARANCE_CONTRAST_INSUFFICIENT', traceId: 'abc', violations: [violation], extra: { nested: [1] } }, 422));
    expect(error.members).toEqual({ code: 'WIDGET_APPEARANCE_CONTRAST_INSUFFICIENT', traceId: 'abc', violations: [violation], extra: { nested: [1] } });
    expect(Object.isFrozen(error.members)).toBe(true);
  });

  it('is empty for a body that is not a problem, and when built without members', async () => {
    expect((await toApiError(new Response('<html>', { status: 502, headers: { 'content-type': 'text/html' } }))).members).toEqual({});
    expect(new TasukeApiError({ status: 500 }).members).toEqual({});
  });

  it('reads the contrast violations of WIDGET_APPEARANCE_CONTRAST_INSUFFICIENT, with their field and suggestion', async () => {
    const error = await toApiError(problemResponse({ ...standard, code: 'WIDGET_APPEARANCE_CONTRAST_INSUFFICIENT', violations: [violation] }, 422));
    expect(widgetContrastViolationsOf(error)).toEqual([violation]);
    expect(widgetContrastBreaksOf(error)).toBeUndefined();
  });

  it('reads the products of WIDGET_APPEARANCE_BREAKS_PRODUCTS', async () => {
    const products = [{ productId: 'p-1', productName: 'Billing', violations: [violation] }];
    const error = await toApiError(problemResponse({ ...standard, code: 'WIDGET_APPEARANCE_BREAKS_PRODUCTS', products }, 422));
    expect(widgetContrastBreaksOf(error)).toEqual(products);
    expect(widgetContrastViolationsOf(error)).toBeUndefined();
  });

  it.each([
    ['another code', { code: 'VALIDATION_FAILED', violations: [violation] }],
    ['no violations', { code: 'WIDGET_APPEARANCE_CONTRAST_INSUFFICIENT' }],
    ['violations that are not a list', { code: 'WIDGET_APPEARANCE_CONTRAST_INSUFFICIENT', violations: 'x' }],
  ])('reads no contrast violations for %s', async (_label, members) => {
    expect(widgetContrastViolationsOf(await toApiError(problemResponse({ ...standard, ...members }, 422)))).toBeUndefined();
  });

  it.each([
    ['a malformed violation', { ...violation, suggestion: 3 }],
    ['a suggestion that is not a colour', { ...violation, suggestion: 'red' }],
    ['a field that is not a colour of a theme', { ...violation, field: 'radius' }],
    ['a field of an unknown theme', { ...violation, field: 'colors.sepia.ink' }],
    ['a field with something after the colour', { ...violation, field: 'colors.light.ink.x' }],
    ['an unknown pair', { ...violation, pair: 'ink/logo' }],
    ['a field of the other theme', { ...violation, field: 'colors.dark.edge' }],
    ['something that is not an object', 'edge/surface'],
  ])('drops %s and keeps the valid violations beside it', async (_label, invalid) => {
    const dark = { ...violation, theme: 'dark', field: 'colors.dark.ink', pair: 'ink/surface' };
    const error = await toApiError(problemResponse({ ...standard, code: 'WIDGET_APPEARANCE_CONTRAST_INSUFFICIENT', violations: [violation, invalid, dark] }, 422));
    expect(widgetContrastViolationsOf(error)).toEqual([violation, dark]);
  });

  it('reads an empty list when every violation is unknown, since the refusal still stands', async () => {
    const error = await toApiError(problemResponse({ ...standard, code: 'WIDGET_APPEARANCE_CONTRAST_INSUFFICIENT', violations: [{ ...violation, pair: 'ink/logo' }] }, 422));
    expect(widgetContrastViolationsOf(error)).toEqual([]);
  });

  it('keeps a product with only the violations it can read, a violation of an unknown pair left out', async () => {
    const products = [{ productId: 'p-1', productName: 'Billing', violations: [violation, { ...violation, pair: 'surface/ink' }] }];
    const error = await toApiError(problemResponse({ ...standard, code: 'WIDGET_APPEARANCE_BREAKS_PRODUCTS', products }, 422));
    expect(widgetContrastBreaksOf(error)).toEqual([{ productId: 'p-1', productName: 'Billing', violations: [violation] }]);
  });

  it('keeps a product named in full whose violations are all unknown, so the panel still lists it', async () => {
    const products = [{ productId: 'p-1', productName: 'Billing', violations: [{ ...violation, field: 'colors.dark.edge' }] }];
    const error = await toApiError(problemResponse({ ...standard, code: 'WIDGET_APPEARANCE_BREAKS_PRODUCTS', products }, 422));
    expect(widgetContrastBreaksOf(error)).toEqual([{ productId: 'p-1', productName: 'Billing', violations: [] }]);
  });

  it('drops a malformed product and keeps the others', async () => {
    const billing = { productId: 'p-2', productName: 'Billing', violations: [violation] };
    const products = [{ productId: 'p-1', violations: [violation] }, { productId: 'p-3', productName: 'Ops', violations: 'x' }, null, billing];
    const error = await toApiError(problemResponse({ ...standard, code: 'WIDGET_APPEARANCE_BREAKS_PRODUCTS', products }, 422));
    expect(widgetContrastBreaksOf(error)).toEqual([billing]);
  });

  it.each([
    ['another code', { code: 'WIDGET_APPEARANCE_CONTRAST_INSUFFICIENT', products: [] }],
    ['no products', { code: 'WIDGET_APPEARANCE_BREAKS_PRODUCTS' }],
    ['products that are not a list', { code: 'WIDGET_APPEARANCE_BREAKS_PRODUCTS', products: { productId: 'p-1' } }],
  ])('reads no products for %s', async (_label, members) => {
    expect(widgetContrastBreaksOf(await toApiError(problemResponse({ ...standard, ...members }, 422)))).toBeUndefined();
  });
});

// ADR-0118 §3: the keys a 422 CUSTOM_FIELD_INVALID or CUSTOM_FIELD_NOT_AVAILABLE refuses, each with its fixed reason, never a value.
describe('customFieldErrorsOf', () => {
  const problem = { type: 'https://errors.example.test/x', title: 'Custom field invalid', status: 422, detail: 'x', instance: '/v1/tickets' };

  it.each(['CUSTOM_FIELD_INVALID', 'CUSTOM_FIELD_NOT_AVAILABLE'])('reads the refused keys of %s, leaving out an entry it cannot read', async (code) => {
    const customFieldErrors = [{ key: 'projectId', reason: 'REQUIRED' }, { key: 'appVersion', reason: 'TOO_LONG' }, { key: 'x' }, { key: 'y', reason: 'SOMETHING_NEW' }, 'z'];
    const error = await toApiError(problemResponse({ ...problem, code, customFieldErrors }, 422));
    expect(customFieldErrorsOf(error)).toEqual([{ key: 'projectId', reason: 'REQUIRED' }, { key: 'appVersion', reason: 'TOO_LONG' }]);
  });

  it('reads nothing for another code, or when the member is not a list', async () => {
    expect(customFieldErrorsOf(await toApiError(problemResponse({ ...problem, code: 'VALIDATION_FAILED', customFieldErrors: [{ key: 'a', reason: 'TYPE' }] }, 422)))).toBeUndefined();
    expect(customFieldErrorsOf(await toApiError(problemResponse({ ...problem, code: 'CUSTOM_FIELD_INVALID', customFieldErrors: { key: 'a' } }, 422)))).toBeUndefined();
  });
});
