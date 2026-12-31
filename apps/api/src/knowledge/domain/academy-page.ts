import type { Result } from '../../shared/kernel/result.js';
import { InvalidKnowledgeSettingsError } from './article.errors.js';
import { parseSecureUrl } from './secure-url.js';

/** A bound ADR-0170 does not fix. */
export const MAX_ACADEMY_URL = 500;
/** What `<tasuke-academy>` reads in the address of its page to open an article (ADR-0170 §8). `test/knowledge-contract-limits.spec.ts` ties it to the widget's. */
export const ARTICLE_PARAMETER = 'tasuke-article';
/** All that it reads there (ADR-0188), from the page of the menu up. The same test ties them. */
export const PLACE_PARAMETERS = ['tasuke-page', 'tasuke-topic', 'tasuke-path', 'tasuke-course', ARTICLE_PARAMETER, 'tasuke-certificate'] as const;

/**
 * The page of the product where its academy is (ADR-0170 §8), as a browser writes its address: `https`, the only one a reply may link (ADR-0087 §2), without a user or a password. What was
 * open in the academy when somebody copied it is taken off. Left blank, there is none.
 */
export function parseAcademyUrl(raw: string | null): Result<string | null, InvalidKnowledgeSettingsError> {
  const url = parseSecureUrl(raw, MAX_ACADEMY_URL, ({ searchParams }) => {
    for (const name of PLACE_PARAMETERS) if (searchParams.has(name)) searchParams.delete(name); // only then: deleting writes the rest again
  });
  return url.mapErr((reason) => new InvalidKnowledgeSettingsError('academyUrl', reason));
}

/** The address that opens an article in the academy of that page. What the page's own query says stays as it is written. */
export function articleUrl(academyUrl: string, articleId: string): string {
  const url = new URL(academyUrl);
  url.search = `${url.search === '' ? '?' : `${url.search}&`}${ARTICLE_PARAMETER}=${articleId}`;
  return url.href;
}
