import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { InvalidArticleCaptionsError } from '../article-captions.errors.js';
import { MAX_CAPTION_CUE_TEXT, MAX_CAPTION_CUES, MAX_CAPTIONS_TEXT, newArticleCaptions } from '../article-captions.js';
import type { CaptionCue } from '../article-captions.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const VIDEO = '00000000-0000-7000-8000-0000000000d1';
const ANA = '00000000-0000-7000-8000-0000000000e1';
const NOW = new Date('2026-12-29T12:00:00.000Z');

const ctx = new DefaultDomainContextFactory(new FakeClock(NOW), new FakeIdGenerator()).create({
  actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ANA, tenantAdmin: false, memberships: [], teamIds: [] },
});
const cue = (start: number, end: number, text = 'Hola'): CaptionCue => ({ start, end, text });
const captions = (cues: readonly CaptionCue[], duration = 60) => newArticleCaptions({ id: VIDEO, productId: PRODUCT, duration }, cues, ctx);
const many = (count: number, text = 'x') => Array.from({ length: count }, (_, index) => cue(index, index + 1, text));

describe('the subtitles of a video (ADR-0179 §5)', () => {
  it('are lines of one video, each with when it is read, in the order of the video', () => {
    expect(expectOk(captions([cue(5000, 7000, 'Elige Subir.'), cue(1000, 4000, 'Abre la obra.')]))).toEqual({
      id: expect.any(String) as string,
      productId: PRODUCT,
      videoId: VIDEO,
      cues: [cue(1000, 4000, 'Abre la obra.'), cue(5000, 7000, 'Elige Subir.')],
      createdAt: NOW,
      createdBy: ANA,
      usedAt: NOW,
      removedAt: null,
    });
  });

  it('keep only text: no spaces around, no control characters, and no empty line inside, which would end it in a file', () => {
    const said = (text: string) => expectOk(captions([cue(0, 1, text)])).cues[0]?.text;
    expect(said('  Elige Subir \r\n\r\n  y espera.\u0000\u0007 ')).toBe('Elige Subir\ny espera.');
    expect(said('2 < 3 & <b>«Subir»</b>')).toBe('2 < 3 & <b>«Subir»</b>'); // it is text, whatever it looks like
  });

  it('leave out a line with nothing to read, which is how somebody takes one away', () => {
    expect(expectOk(captions([cue(0, 1000), cue(1000, 2000, ' \n ')])).cues).toEqual([cue(0, 1000)]);
  });

  it('take two lines at once, one that ends after the video and one that begins as it ends', () => {
    expect(captions([cue(0, 5000), cue(1000, 90_000), cue(60_999, 61_500)]).isOk()).toBe(true);
  });

  it('take as many lines, and as long, as they may be', () => {
    expect(captions(many(MAX_CAPTION_CUES)).isOk()).toBe(true);
    expect(captions([cue(0, 1, '😀'.repeat(MAX_CAPTION_CUE_TEXT))]).isOk()).toBe(true);
    expect(captions(many(MAX_CAPTIONS_TEXT / 100, 'x'.repeat(100))).isOk()).toBe(true);
  });

  it.each<[string, readonly CaptionCue[], string]>([
    ['none', [], 'REQUIRED'],
    ['only lines with nothing to read', [cue(0, 1, ' ')], 'REQUIRED'],
    ['too many', many(MAX_CAPTION_CUES + 1), 'TOO_MANY'],
    ['a line that is too long', [cue(0, 1, 'x'.repeat(MAX_CAPTION_CUE_TEXT + 1))], 'TOO_LONG'],
    ['too much text in all', many(MAX_CAPTIONS_TEXT / 100 + 1, 'x'.repeat(100)), 'TOO_LONG'],
    ['one that ends before it begins', [cue(2000, 1000)], 'INVALID'],
    ['one that lasts nothing', [cue(1000, 1000)], 'INVALID'],
    ['one from before the video', [cue(-1, 1000)], 'INVALID'],
    ['part of a millisecond', [cue(0.5, 1000)], 'INVALID'],
    ['those of a longer video', [cue(0, 1000), cue(61_000, 62_000)], 'AFTER_THE_VIDEO'],
  ])('refuse %s', (_, cues, reason) => {
    expect(expectErr(captions(cues), InvalidArticleCaptionsError)).toMatchObject({ code: 'INVALID_ARTICLE_CAPTIONS', reason, problemField: { field: 'cues', reason } });
  });
});
