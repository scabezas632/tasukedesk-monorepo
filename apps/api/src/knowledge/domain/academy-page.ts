import type { Result } from '../../shared/kernel/result.js';
import { InvalidKnowledgeSettingsError } from './article.errors.js';
import { parseSecureUrl } from './secure-url.js';

/** A bound ADR-0170 does not fix. */
export const MAX_ACADEMY_URL = 500;
/** What `<tasuke-academy>` reads in the address of its page to open an article (ADR-0170 §8). `test/knowledge-contract-limits.spec.ts` ties it to the widget's. */
export const ARTICLE_PARAMETER = 'tasuke-article';

/**
 * The page of the product where its academy is (ADR-0170 §8), as a browser writes its address: `https`, the only one a reply may link (ADR-0087 §2), without a user or a password. The article
 * it was open at when somebody copied it is taken off. Left blank, there is none.
 */
export function parseAcademyUrl(raw: string | null): Result<string | null, InvalidKnowledgeSettingsError> {
  const url = parseSecureUrl(raw, MAX_ACADEMY_URL, ({ searchParams }) => {
    if (searchParams.has(ARTICLE_PARAMETER)) searchParams.delete(ARTICLE_PARAMETER);
  });
  return url.mapErr((reason) => new InvalidKnowledgeSettingsError('academyUrl', reason));
}

/** The address that opens an article in the academy of that page. What the page's own query says stays as it is written. */
export function articleUrl(academyUrl: string, articleId: string): string {
  const url = new URL(academyUrl);
  url.search = `${url.search === '' ? '?' : `${url.search}&`}${ARTICLE_PARAMETER}=${articleId}`;
  return url.href;
}
