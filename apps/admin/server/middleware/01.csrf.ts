import { CSRF_HEADER } from '../../shared/utils/csrf-header';
/** Same-origin check plus a custom header on every mutating route under /api (see csrf.ts for why both). */
export default defineEventHandler((event) => {
  const refusal = csrfRefusal({
    method: event.method,
    pathname: getRequestURL(event).pathname,
    origin: getRequestHeader(event, 'origin'),
    expectedOrigin: panelOrigin(event),
    csrfHeader: getRequestHeader(event, CSRF_HEADER),
  });
  if (refusal !== undefined) throw createError({ statusCode: 403, data: { code: refusal } });
});
