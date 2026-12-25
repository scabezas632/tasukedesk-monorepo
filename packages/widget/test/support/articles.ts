import type { Page, Route } from '@playwright/test';
import { DEMO_ARTICLES, DEMO_PICTURE } from '../../dev/demo-articles.ts';

/** Three articles about signing in, the first with one of each thing an article can have. */
const offered = DEMO_ARTICLES.slice(0, 3).map(({ id, title, summary, language }) => ({ id, title, summary, language }));

const json = (route: Route, body: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });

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
  await page.route('**/v1/me/articles/*', (route) => json(route, { ...offered[0], text: DEMO_ARTICLES[0]?.text, videos: [] }));
  await page.route('**/v1/me/articles/*/reading', (route) => route.fulfill({ status: 204 }));
  await page.route('**/v1/me/articles/*/images/*', (route) => route.fulfill({ status: 200, contentType: 'image/svg+xml', body: DEMO_PICTURE }));
  return asked;
}
