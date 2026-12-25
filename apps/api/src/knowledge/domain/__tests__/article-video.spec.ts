import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { InvalidArticleVideoError } from '../article-video.errors.js';
import { MAX_ARTICLE_VIDEO_BYTES, MAX_ARTICLE_VIDEO_SECONDS, newArticleVideo } from '../article-video.js';
import type { ArticleVideoVersion } from '../article-video.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const ANA = '00000000-0000-7000-8000-0000000000e1';
const NOW = new Date('2026-12-25T12:00:00.000Z');

const ctx = new DefaultDomainContextFactory(new FakeClock(NOW), new FakeIdGenerator()).create({
  actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ANA, tenantAdmin: false, memberships: [], teamIds: [] },
});
const FULL: ArticleVideoVersion = { quality: '1080p', width: 1920, height: 1080, size: 200_000_000 };
const LIGHT: ArticleVideoVersion = { quality: '480p', width: 854, height: 480, size: 50_000_000 };
const video = (change: { duration?: number; versions?: readonly ArticleVideoVersion[] } = {}) => newArticleVideo({ productId: PRODUCT, duration: 360, versions: [FULL, LIGHT], ...change }, ctx);

describe('a video of a product (ADR-0170 §1)', () => {
  it('is announced with its length and its versions, from the heaviest to the lightest, and is not ready yet', () => {
    expect(expectOk(video({ versions: [LIGHT, FULL] }))).toEqual({
      id: expect.any(String) as string,
      productId: PRODUCT,
      duration: 360,
      versions: [FULL, LIGHT],
      readyAt: null,
      createdAt: NOW,
      createdBy: ANA,
      usedAt: NOW,
      removedAt: null,
    });
  });

  it('takes a standing one, a wide one and one smaller than its quality', () => {
    for (const [width, height] of [[1080, 1920], [1920, 804], [1600, 900], [2, 2]] as const) expect(video({ versions: [{ ...FULL, width, height }] }).isOk()).toBe(true);
  });

  it.each([
    ['half an hour', { duration: MAX_ARTICLE_VIDEO_SECONDS }],
    ['the largest file', { versions: [{ ...FULL, size: MAX_ARTICLE_VIDEO_BYTES }] }],
  ])('takes %s', (_, change) => {
    expect(video(change).isOk()).toBe(true);
  });

  it.each([
    ['more than half an hour', { duration: MAX_ARTICLE_VIDEO_SECONDS + 1 }, 'duration', 'TOO_LONG'],
    ['no length', { duration: 0 }, 'duration', 'INVALID'],
    ['part of a second', { duration: 1.5 }, 'duration', 'INVALID'],
    ['no version', { versions: [] }, 'versions', 'INVALID'],
    ['a quality twice', { versions: [FULL, FULL] }, 'versions', 'INVALID'],
    ['a version larger than its quality', { versions: [{ ...LIGHT, width: 1280, height: 720 }] }, 'versions', 'INVALID'],
    ['a version wider than its quality', { versions: [{ ...FULL, width: 2560, height: 1080 }] }, 'versions', 'INVALID'],
    ['a version without a side', { versions: [{ ...FULL, height: 0 }] }, 'versions', 'INVALID'],
    ['an empty file', { versions: [{ ...FULL, size: 0 }] }, 'versions', 'INVALID'],
    ['too heavy a file', { versions: [LIGHT, { ...FULL, size: MAX_ARTICLE_VIDEO_BYTES + 1 }] }, 'versions', 'TOO_LARGE'],
  ])('refuses %s', (_, change, field, reason) => {
    expect(expectErr(video(change), InvalidArticleVideoError)).toMatchObject({ field, reason, problemField: { field, reason } });
  });
});
