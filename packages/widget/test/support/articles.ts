import type { Page, Route } from '@playwright/test';
import { DEMO_ARTICLES, DEMO_PICTURE } from '../../dev/demo-articles.ts';

/** Three articles about signing in, the first with one of each thing an article can have. */
const offered = DEMO_ARTICLES.slice(0, 3).map(({ id, title, summary, language }) => ({ id, title, summary, language }));

export const ENGLISH = { language: 'en', title: 'Sign in again', text: 'Open your **profile** and sign in again.' };

const json = (route: Route, body: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });

/** Two frames of 160 by 90, red and blue, that never stop. */
export const MOVING_PICTURE = Buffer.from('UklGRiYBAABXRUJQVlA4WAoAAAACAAAAnwAAWQAAQU5JTQYAAAD/////AABBTk1GfAAAAAAAAAAAAJ8AAFkAAMgAAAJWUDggZAAAAJAGAJ0BKqAAWgA/OZzKXq8rKKUgiAHgJwlpbuF0oOvAHdF4gqOe251l+WQe2IvEFRz2xGEMGnOQcuvL9KAA/v1G797lopFf+1P3s/CfRql2W4aRZA8aBqLONRBAACUU30FOAABBTk1GdgAAAAAAAAAAAJ8AAFkAAMgAAABWUDggXgAAABQGAJ0BKqAAWgA/OZS9XoIIAAJwlpbuF0oPCAHcjnYF8Vtkc7AvitsjnYF8mADpk6vWpc0ZQvjgAAD+/WKT/ih5rewdyfvelldAFNIX4HvtfBEj48ovyzAB6mBAAAA=', 'base64');

/** A product that offers its articles (ADR-0170 §4). Returns what the widget asked for. */
export async function serveArticles(page: Page): Promise<unknown[]> {
  const asked: unknown[] = [];
  await page.route('**/v1/me/form', (route) => json(route, { fields: [], topics: [], suggestsArticles: true }));
  await page.route('**/v1/me/article-suggestions', (route) => {
    const body = route.request().postDataJSON() as { text?: string };
    asked.push(body);
    return json(route, { items: body.text === undefined ? offered.slice(0, 2) : offered });
  });
  await page.route('**/v1/me/article-suggestions/shown', (route) => route.fulfill({ status: 204 }));
  // ADR-0172: the article that opens has a version in each language, and the read says which one with `?language=`.
  await page.route('**/v1/me/articles/*', (route) => {
    const english = new URL(route.request().url()).searchParams.get('language') === 'en';
    return json(route, { ...offered[0], ...(english ? ENGLISH : { text: DEMO_ARTICLES[0]?.text }), languages: ['es', 'en'], video: null, videos: [] });
  });
  await page.route('**/v1/me/articles/*/reading', (route) => route.fulfill({ status: 204 }));
  await page.route('**/v1/me/articles/*/images/*', (route) => route.fulfill({ status: 200, contentType: 'image/svg+xml', body: DEMO_PICTURE }));
  return asked;
}
