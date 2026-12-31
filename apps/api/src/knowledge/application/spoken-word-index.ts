import type { ArticleCaptions, CaptionCue } from '../domain/article-captions.js';
import type { ArticleCaptionsRepository } from '../domain/article-captions.repository.js';
import { spokenTermsOf } from '../domain/article-terms.js';
import type { ArticleTerms } from '../domain/article-terms.js';

/** Some 60 MB with their words: five hundred videos of ten minutes. */
const MAX_KEPT_CHARACTERS = 5_000_000;
/** How many are read at a time, so that a large product never holds the process for long. */
const CAPTIONS_AT_ONCE = 50;

/** What a video says in one language. */
export interface SpokenText {
  readonly videoId: string;
  readonly terms: ArticleTerms;
  readonly cues: readonly CaptionCue[];
}

/**
 * ADR-0187: what the videos of the articles say, in the memory of the API, for the same reason as the words of the articles: what a customer looks for never reaches the database. Subtitles
 * never change, so nothing has to be told when they are corrected: the old ones stop being asked for, and the least recently used leave first.
 */
export class SpokenWordIndex {
  /** By the id of the subtitles, in order of use, the last used at the end. */
  private readonly kept = new Map<string, SpokenText & { readonly size: number }>();
  private size = 0;

  constructor(
    private readonly captions: Pick<ArticleCaptionsRepository, 'read'>,
    private readonly max = MAX_KEPT_CHARACTERS,
  ) {}

  /** Those of the product among these, by id. One it does not have is left out. */
  async find(productId: string, ids: readonly string[]): Promise<ReadonlyMap<string, SpokenText>> {
    const found = new Map<string, SpokenText>();
    const missing: string[] = [];
    for (const id of new Set(ids)) {
      const text = this.kept.get(id);
      if (text === undefined) {
        missing.push(id);
        continue;
      }
      this.kept.delete(id);
      this.kept.set(id, text);
      found.set(id, text);
    }
    for (let from = 0; from < missing.length; from += CAPTIONS_AT_ONCE) {
      for (const captions of await this.captions.read(productId, missing.slice(from, from + CAPTIONS_AT_ONCE))) found.set(captions.id, this.keep(captions));
    }
    return found;
  }

  private keep({ id, videoId, cues }: ArticleCaptions): SpokenText {
    const before = this.kept.get(id); // somebody who asked at once has read them already
    if (before !== undefined) return before;
    const text = { videoId, terms: spokenTermsOf(cues), cues, size: cues.reduce((sum, cue) => sum + cue.text.length, 0) };
    this.kept.set(id, text);
    this.size += text.size;
    for (const [oldest, { size }] of this.kept) {
      if (this.size <= this.max) break;
      this.kept.delete(oldest);
      this.size -= size;
    }
    return text;
  }
}
