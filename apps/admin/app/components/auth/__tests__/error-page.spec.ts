import { describe, expect, it } from 'vitest';
import { errorPage } from '../error-page';

// What the panel's error page (app/error.vue, proposal 1) shows for an error Nuxt hands it, and for whoever is looking.

describe('the view model of the error page', () => {
  it('reads a missing page as «not found», with the path the router could not match, Tasu searching and no retry', () => {
    const view = errorPage({ status: 404, statusText: 'Page not found: /tickts/IBU-12', data: { path: '/tickts/IBU-12' } }, true);
    expect(view).toEqual({ kind: 'notFound', status: 404, path: '/tickts/IBU-12', pose: 'searching', retry: false, exit: { to: '/inbox', key: 'errorPage.toInbox' } });
  });

  it('shows only the path of a missing page: never its query or fragment, which repeat whatever the link carried', () => {
    expect(errorPage({ status: 404, data: { path: '/tickts/IBU-12?product=p1&token=x#notes' } }, true).path).toBe('/tickts/IBU-12');
  });

  it('falls back to the page the browser shows when a 404 does not say which path it was', () => {
    expect(errorPage({ statusCode: 404 }, true, '/missing?x=1').path).toBe('/missing');
    expect(errorPage({ statusCode: 404 }, true).path).toBeUndefined();
  });

  it('reads any other status as a failure, with Tasu fixing, a retry and the status only', () => {
    const view = errorPage({ status: 503, statusText: 'upstream db-7 refused', message: 'internal detail', data: { path: '/inbox', detail: 'stack' } }, true, '/inbox');
    expect(view).toEqual({ kind: 'failed', status: 503, path: undefined, pose: 'fixing', retry: true, exit: { to: '/inbox', key: 'errorPage.toInbox' } });
  });

  it('reads the status Nuxt 4 names `status` and the older `statusCode` alike', () => {
    expect(errorPage({ statusCode: 500 }, true).status).toBe(500);
    expect(errorPage({ status: 502, statusCode: 500 }, true).status).toBe(502);
  });

  it.each([
    ['no status', {}],
    ['a status that is not a number', { status: '404' }],
    ['a status outside the errors', { status: 200 }],
    ['a status that is no HTTP code', { status: 4040 }],
    ['nothing at all', undefined],
    ['a plain error thrown while rendering', new TypeError('x is undefined')],
  ])('reads %s as a failure of 500', (_, error) => {
    expect(errorPage(error, false)).toMatchObject({ kind: 'failed', status: 500, retry: true });
  });

  it('leads a signed-in agent to the inbox and anybody else to the sign-in', () => {
    expect(errorPage({ status: 404 }, true).exit).toEqual({ to: '/inbox', key: 'errorPage.toInbox' });
    expect(errorPage({ status: 404 }, false).exit).toEqual({ to: '/login', key: 'errorPage.toLogin' });
    expect(errorPage({ status: 500 }, false).exit).toEqual({ to: '/login', key: 'errorPage.toLogin' });
  });
});
