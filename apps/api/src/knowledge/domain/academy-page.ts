import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { InvalidKnowledgeSettingsError } from './article.errors.js';

/** A bound ADR-0170 does not fix. */
export const MAX_ACADEMY_URL = 500;
/** What `<tasuke-academy>` reads in the address of its page to open an article (ADR-0170 §8). `test/knowledge-contract-limits.spec.ts` ties it to the widget's. */
export const ARTICLE_PARAMETER = 'tasuke-article';

/**
 * The page of the product where its academy is (ADR-0170 §8), as a browser writes its address: `https`, the only one a reply may link (ADR-0087 §2), without a user or a password. The article
 * it was open at when somebody copied it is taken off. Left blank, there is none.
 */
export function parseAcademyUrl(raw: string | null): Result<string | null, InvalidKnowledgeSettingsError> {
  const written = raw?.trim() ?? '';
  if (written === '') return Ok(null);
  const url = URL.parse(written);
  if (url === null || url.protocol !== 'https:' || url.username !== '' || url.password !== '') return Err(new InvalidKnowledgeSettingsError('academyUrl', 'INVALID'));
  if (url.searchParams.has(ARTICLE_PARAMETER)) url.searchParams.delete(ARTICLE_PARAMETER);
  return url.href.length > MAX_ACADEMY_URL ? Err(new InvalidKnowledgeSettingsError('academyUrl', 'TOO_LONG')) : Ok(url.href);
}

/** The address that opens an article in the academy of that page. What the page's own query says stays as it is written. */
export function articleUrl(academyUrl: string, articleId: string): string {
  const url = new URL(academyUrl);
  url.search = `${url.search === '' ? '?' : `${url.search}&`}${ARTICLE_PARAMETER}=${articleId}`;
  return url.href;
}
