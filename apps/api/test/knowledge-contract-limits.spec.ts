import { readFile } from 'node:fs/promises';
import { articleLanguageSchema, articlePlaceSchema, articleStatusSchema, changeKnowledgeSettingsRequestSchema, createArticleRequestSchema, MAX_ACADEMY_NAME, MAX_ACADEMY_URL, MAX_ARTICLE_IMAGE_BYTES, MAX_ARTICLE_IMAGES, MAX_ARTICLE_SUMMARY, MAX_ARTICLE_TEXT, MAX_ARTICLE_TITLE, MAX_ARTICLE_TOPICS, MAX_SUGGESTED_ARTICLES } from '@tasuke/contracts';
import { describe, expect, it } from 'vitest';
import { ARTICLE_PARAMETER, MAX_ACADEMY_URL as MAX_KEPT_ACADEMY_URL } from '../src/knowledge/domain/academy-page.js';
import * as images from '../src/knowledge/domain/article-image.js';
import { ReadingPlace } from '../src/knowledge/domain/article-reading.js';
import { MAX_SUGGESTIONS } from '../src/knowledge/domain/article-suggestions.js';
import * as domain from '../src/knowledge/domain/article.js';
import type { ArticleContent } from '../src/knowledge/domain/article.js';
import * as settings from '../src/knowledge/domain/knowledge-settings.js';
import { DefaultDomainContextFactory } from '../src/shared/kernel/domain-context.js';
import { FakeClock } from './fakes/fake-clock.js';
import { FakeIdGenerator } from './fakes/fake-id-generator.js';
import { TEST_TENANT_ID } from './support/tenant.js';

/** The wire schemas cannot import the domain, so the limits of an article are written twice (ADR-0170 §1). This is the gate between them. */
describe('the limits of the article contracts are the limits of the domain', () => {
  const ctx = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
  const productId = '00000000-0000-7000-8000-0000000000aa';
  const topic = (index: number): string => `00000000-0000-7000-8000-${String(index).padStart(12, '0')}`;
  const content = (change: Partial<ArticleContent>): ArticleContent => ({ title: 'Uno', summary: '', text: '', topicIds: [], language: 'es', ...change });

  it('writes the same numbers, states and languages', () => {
    expect([MAX_ARTICLE_TITLE, MAX_ARTICLE_SUMMARY, MAX_ARTICLE_TEXT, MAX_ARTICLE_TOPICS]).toEqual([domain.MAX_ARTICLE_TITLE, domain.MAX_ARTICLE_SUMMARY, domain.MAX_ARTICLE_TEXT, domain.MAX_ARTICLE_TOPICS]);
    expect([MAX_ARTICLE_IMAGES, MAX_ARTICLE_IMAGE_BYTES]).toEqual([domain.MAX_ARTICLE_IMAGES, images.MAX_ARTICLE_IMAGE_BYTES]);
    expect([MAX_SUGGESTED_ARTICLES, MAX_ACADEMY_NAME, MAX_ACADEMY_URL]).toEqual([MAX_SUGGESTIONS, settings.MAX_ACADEMY_NAME, MAX_KEPT_ACADEMY_URL]);
    expect(articlePlaceSchema.options).toEqual(Object.values(ReadingPlace));
    expect(articleLanguageSchema.options).toEqual([...domain.ARTICLE_LANGUAGES]);
    expect(articleStatusSchema.options).toEqual(['DRAFT', 'PUBLISHED', 'ARCHIVED'] satisfies domain.ArticleStatus[]);
  });

  /** The API answers which field is too long, so the contract lets through whatever the domain may still accept: a character may take several units on the wire. */
  it.each([
    ['title', 'x'.repeat(MAX_ARTICLE_TITLE), true],
    ['title', '😀'.repeat(MAX_ARTICLE_TITLE), true],
    ['title', 'x'.repeat(MAX_ARTICLE_TITLE + 1), false],
    ['summary', '😀'.repeat(MAX_ARTICLE_SUMMARY), true],
    ['summary', 'x'.repeat(MAX_ARTICLE_SUMMARY + 1), false],
    ['text', '😀'.repeat(MAX_ARTICLE_TEXT), true],
    ['text', 'x'.repeat(MAX_ARTICLE_TEXT + 1), false],
  ] as const)('lets the domain judge the length of the %s', (field, value, accepted) => {
    const draft = content({ [field]: value });
    expect(createArticleRequestSchema.safeParse({ ...draft, productId }).success).toBe(true);
    expect(domain.Article.create({ productId, content: draft }, ctx).isOk()).toBe(accepted);
  });

  it.each([
    [{ academyName: '😀'.repeat(MAX_ACADEMY_NAME) }, true],
    [{ academyName: 'x'.repeat(MAX_ACADEMY_NAME + 1) }, false],
    [{ academyUrl: 'https://app.example.com/'.padEnd(MAX_ACADEMY_URL, 'x') }, true],
    [{ academyUrl: 'https://app.example.com/'.padEnd(MAX_ACADEMY_URL + 1, 'x') }, false],
  ] as const)('lets the domain judge the length of the name and of the address of the academy (%#)', (changes, accepted) => {
    expect(changeKnowledgeSettingsRequestSchema.safeParse(changes).success).toBe(true);
    expect(settings.KnowledgeSettings.initial(productId).change(changes, ctx).isOk()).toBe(accepted);
  });

  it('names an article in the address of the academy as the academy reads it (ADR-0170 §8)', async () => {
    const element = await readFile(new URL('../../../packages/widget/src/elements/academy.ts', import.meta.url), 'utf8');
    expect(element).toContain(`const ARTICLE_PARAMETER = '${ARTICLE_PARAMETER}';`);
  });

  it('takes as many topics as the domain, and not one more', () => {
    for (const [count, accepted] of [[MAX_ARTICLE_TOPICS, true], [MAX_ARTICLE_TOPICS + 1, false]] as const) {
      const draft = content({ topicIds: Array.from({ length: count }, (_, index) => topic(index)) });
      expect(createArticleRequestSchema.safeParse({ ...draft, productId }).success).toBe(accepted);
      expect(domain.Article.create({ productId, content: draft }, ctx).isOk()).toBe(accepted);
    }
  });
});
