import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { InvalidArticleError } from './article.errors.js';
import { parseSecureUrl } from './secure-url.js';
import { parseLine } from './text-line.js';

/** ADR-0189: the screen of the product that an article explains, in the words of one language. */
export interface ArticleScreen {
  readonly name: string;
  readonly url: string;
}

/** It is read on a button. */
export const MAX_SCREEN_NAME = 40;
export const MAX_SCREEN_URL = 500;

/** As it is kept, or the part of it that is wrong. Without a name and an address there is none. */
export function parseScreen(raw: ArticleScreen | null): Result<ArticleScreen | null, InvalidArticleError> {
  if (raw === null) return Ok(null);
  const [name, url] = [parseLine(raw.name, MAX_SCREEN_NAME), parseSecureUrl(raw.url, MAX_SCREEN_URL)];
  if (name.isErr()) return Err(new InvalidArticleError('screen.name', name.unwrapErr()));
  if (url.isErr()) return Err(new InvalidArticleError('screen.url', url.unwrapErr()));
  const [said, address] = [name.unwrap(), url.unwrap()];
  if (address === null) return said === '' ? Ok(null) : Err(new InvalidArticleError('screen.url', 'REQUIRED'));
  return said === '' ? Err(new InvalidArticleError('screen.name', 'REQUIRED')) : Ok({ name: said, url: address });
}

export const sameScreen = (a: ArticleScreen | null, b: ArticleScreen | null): boolean => a?.name === b?.name && a?.url === b?.url;
