import { articleImagesOf, parseArticleMarkdown } from '@tasuke/sdk';
import type { ArticleCompletion, ArticleDocument, ArticleLanguage, ArticleScreen, CustomerArticle, CustomerArticleVideo, OfferedArticle, OfferedExam, RecordArticleReadingRequestPlace } from '@tasuke/sdk';
import type { ReactiveController, ReactiveControllerHost } from 'lit';
import { errorKeyOf } from '../api/error-copy.js';
import type { WidgetApi } from '../api/widget-api.js';
import type { MessageKey } from '../i18n/messages.js';
import { releaseImage, shownImageOf, wantsLessMotion } from './animated-image.js';
import type { ShownImage } from './animated-image.js';
import { playableVideo } from './article-video.js';
import { chooseArticleLanguage } from './reading-language.js';
import type { PlayableVideo } from './article-video.js';

/** Detail of `tasuke:article-opened` and `tasuke:article-closed` (ADR-0170 §4): the article the customer reads, never what they wrote. */
export interface ArticleReadDetail {
  readonly articleId: string;
}

/** What is known of an article before it is read: all of it when it was offered, its id alone when the page names it. */
export type ArticleToRead = Pick<OfferedArticle, 'id'> & Partial<Pick<OfferedArticle, 'title' | 'language'>>;
/** The same, with the second its video starts at when what opened it said one (ADR-0187). */
export type ArticleToOpen = ArticleToRead & { readonly startsAt?: number };

/** The article open, in place of what offered it. */
export interface OpenArticle extends ArticleToRead {
  /** The published versions, once read (ADR-0172 §3). */
  readonly languages?: readonly ArticleLanguage[];
  readonly body:
    | { readonly kind: 'loading' }
    | { readonly kind: 'error'; readonly reason: MessageKey }
    /**
     * `number`: the publication this is. `document` is missing for a text that does not parse (the API refuses one, so it never should): its words are shown as they are.
     * `minutes`: how long all of it takes (ADR-0178). `video`: the one shown over its words (ADR-0179). `screen`: the one it explains, which only a portal leads to (ADR-0189).
     */
    | {
        readonly kind: 'ready';
        readonly number: number;
        readonly minutes: number;
        readonly summary: string;
        readonly text: string;
        readonly document: ArticleDocument | undefined;
        readonly video: CustomerArticleVideo | null;
        readonly screen: ArticleScreen | null;
      };
}

interface ReaderHost extends ReactiveControllerHost {
  readonly api: WidgetApi | undefined;
  readonly isConnected: boolean;
  /** The language to read in, and the key a choice of it is kept under (ADR-0172 §2). */
  readonly readingLanguage: ArticleLanguage;
  readonly articleLanguageKey: string | undefined;
  /** It writes all that a video says beside it (ADR-0181), which is asked for with the article. */
  readonly writesVideos?: boolean;
}

/** The id may come from the address of the page, which anyone can write: what cannot be one is never asked for. */
const ARTICLE_ID = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;

/** The images an article shows, the cover of its video first: it is over everything else. */
const imagesOf = (article: OpenArticle | undefined): readonly string[] => {
  if (article?.body.kind !== 'ready') return [];
  const { document, video } = article.body;
  return [...(video?.coverId ? [video.coverId] : []), ...(document === undefined ? [] : articleImagesOf(document))];
};
const videoOf = (article: OpenArticle | undefined): string | undefined => (article?.body.kind === 'ready' ? article.body.video?.id : undefined);

/** The article a customer reads (ADR-0170): its words, its images, its video and what the API is told of it. `place` says where they read it, and so which question they answer. */
export class ArticleReader implements ReactiveController {
  open: OpenArticle | undefined;
  /** What the customer answered of the open article, if they did. */
  answered: boolean | undefined;
  /** When the customer completed the open article (ADR-0170 §5): only the academy asks for it, and says it here. `null` while they did not. */
  completion: ArticleCompletion | null = null;
  /** The exam that completes the open article (§6), if it has one: of the academy alone too. */
  exam: OfferedExam | null = null;
  /** Whether passing that exam gives a certificate (§7): the same. */
  givesCertificate = false;
  /** The section of the academy where the open article is (§8), if it offers it: the same. */
  section: CustomerArticle['section'] = null;
  /** The images of the open article that arrived: those of its text and the cover of its video. */
  images: ReadonlyMap<string, ShownImage> = new Map();
  /** Those of them that move and are still now. */
  private paused: ReadonlySet<string> = new Set();
  /** The second the video of what is being read starts at by itself, once. */
  private startsAt: number | undefined;
  /** What plays the video of the open article, if it has one. */
  video: PlayableVideo | undefined;

  /** The version asked for in place of the one on screen, while it is on its way. */
  switching: ArticleLanguage | undefined;
  /** Whether the list of versions is open. */
  choosing = false;
  /** Why the version the customer chose could not be read. */
  languageError: MessageKey | undefined;

  private readonly host: ReaderHost;
  /** Only the answer to the last read of the open article is shown. */
  private asks = 0;
  private readonly place: RecordArticleReadingRequestPlace;
  /** What the API was told of the open article, one thing after another: an answer never arrives before the opening it answers. */
  private told: Promise<unknown> = Promise.resolve();

  constructor(host: ReaderHost, place: RecordArticleReadingRequestPlace) {
    this.host = host;
    this.place = place;
    host.addController(this);
  }

  hostConnected(): void {
    this.loadImages(); // back on the page: the images it let go are loaded again
  }

  hostDisconnected(): void {
    this.releaseImages();
  }

  read(article: ArticleToOpen): void {
    this.startsAt = article.startsAt;
    this.begin(article);
    void this.load();
  }

  private begin({ id, title, language }: ArticleToRead): void {
    this.answered = undefined;
    this.completion = null;
    this.exam = null;
    this.givesCertificate = false;
    this.section = null;
    this.settle();
    this.show({ id, ...(title === undefined ? {} : { title }), ...(language === undefined ? {} : { language }), body: { kind: 'loading' } });
  }

  /** Reads the open article again, after a failure. */
  async retry(): Promise<void> {
    if (this.open === undefined) return;
    this.begin(this.open);
    await this.load();
  }

  offerLanguages(open: boolean): void {
    if (this.choosing === open) return;
    this.choosing = open;
    this.host.requestUpdate();
  }

  /** The customer chose a version in the selector (ADR-0172 §3). It is the same reading: nothing is told of it, and what they answered stays. */
  choose(language: ArticleLanguage): void {
    const article = this.open;
    this.offerLanguages(false);
    if (article?.body.kind !== 'ready' || this.switching === language) return;
    if (article.language !== language) return void this.readIn(language, true);
    this.settle();
    chooseArticleLanguage(this.host.articleLanguageKey, language);
    this.host.requestUpdate();
  }

  /** The reading language changed elsewhere: by another element of the page, or by the product's `lang`. */
  follow(): void {
    const article = this.open;
    if (article === undefined) return;
    const language = this.host.readingLanguage;
    if (article.body.kind === 'loading') void this.load();
    else if (article.body.kind !== 'ready') return;
    else if (article.language === language) this.settle();
    else if (article.languages?.includes(language) === true && this.switching !== language) void this.readIn(language, false);
  }

  /** Drops a version on its way: the one on screen is the one wanted. */
  private settle(): void {
    if (this.switching !== undefined) this.asks += 1;
    this.switching = undefined;
    this.languageError = undefined;
  }

  /** The customer said whether the article helped, or changed their mind. Leaving without an answer tells nothing: it is never taken for a yes. */
  answer(resolved: boolean): void {
    if (this.answered === resolved) return;
    this.answered = resolved;
    this.tell(resolved);
    this.host.requestUpdate();
  }

  close(): void {
    this.settle();
    this.show(undefined);
  }

  isPaused(imageId: string): boolean {
    return this.paused.has(imageId);
  }

  /** Pauses an image that moves (ADR-0179 §9), or plays it again: everywhere the article shows it. */
  toggleMotion(imageId: string): void {
    const paused = new Set(this.paused);
    if (!paused.delete(imageId)) paused.add(imageId);
    this.paused = paused;
    this.host.requestUpdate();
  }

  /** Tells the API what was read (ADR-0170 §4). Nothing waits for it and a failure says nothing. */
  private tell(resolved?: boolean): void {
    const [api, article] = [this.host.api, this.open];
    if (api === undefined || article?.body.kind !== 'ready') return;
    const { language } = article;
    this.told = this.told.then(() => api.recordArticleReading(article.id, this.place, resolved, language)).catch(() => undefined);
  }

  private show(article: OpenArticle | undefined): void {
    this.releaseImages(imagesOf(article));
    if (this.video !== undefined && !(article?.id === this.open?.id && videoOf(article) === videoOf(this.open))) {
      this.video.player.stop();
      this.video = undefined;
    }
    this.choosing = false;
    this.open = article;
    this.host.requestUpdate();
  }

  private async load(): Promise<void> {
    const [api, reading] = [this.host.api, this.open];
    if (api === undefined || reading === undefined) return;
    if (!ARTICLE_ID.test(reading.id)) return this.show({ ...reading, body: { kind: 'error', reason: 'errors.ARTICLE_NOT_FOUND' } });
    this.settle();
    const asked = (this.asks += 1);
    let read: CustomerArticle | undefined;
    let reason: MessageKey | undefined;
    try {
      read = await api.article(reading.id, this.host.readingLanguage);
    } catch (error) {
      reason = errorKeyOf(error);
    }
    if (asked !== this.asks || this.open !== reading) return; // the customer went on
    if (read === undefined) return this.show({ ...reading, body: { kind: 'error', reason: reason as MessageKey } });
    this.put(api, reading, read);
    this.tell();
  }

  /** The same article in another of its versions, over the one on screen. `chosen`: the customer asked for it here, so it is kept once it is read. */
  private async readIn(language: ArticleLanguage, chosen: boolean): Promise<void> {
    const [api, article] = [this.host.api, this.open];
    if (api === undefined || article === undefined) return;
    const asked = (this.asks += 1);
    this.switching = language;
    this.languageError = undefined;
    this.host.requestUpdate();
    let read: CustomerArticle | undefined;
    let reason: MessageKey | undefined;
    try {
      read = await api.article(article.id, language);
    } catch (error) {
      reason = errorKeyOf(error);
    }
    if (asked !== this.asks || this.open !== article) return;
    this.switching = undefined;
    if (read === undefined) {
      if (chosen) this.languageError = reason;
      this.host.requestUpdate();
      return;
    }
    this.put(api, article, read);
    if (chosen) chooseArticleLanguage(this.host.articleLanguageKey, language);
  }

  /** What was read, on screen. An API before this one says neither its section, nor its languages, nor its video, nor the subtitles and the sounds of it, nor its screen. */
  private put(api: WidgetApi, article: OpenArticle, read: CustomerArticle): void {
    const { title, summary, language, languages, text, number, minutes, completion, exam, givesCertificate, video, section, screen } = read;
    const parsed = parseArticleMarkdown(text);
    Object.assign(this, { completion, exam, givesCertificate, section: section ?? null });
    const next: OpenArticle = { id: article.id, title, language, languages: languages ?? [language], body: { kind: 'ready', number, minutes, summary, text, document: parsed.ok ? parsed.document : undefined, video: video ? { ...video, captions: video.captions ?? [], audios: video.audios ?? [] } : null, screen: screen ?? null } };
    this.show(next);
    // The one that is there goes on: another language of the article shows the same video. Nothing of a new one is requested until the customer asks for it.
    if (video) this.video ??= this.playable(api, article.id, video.id);
    this.video?.player.suit();
    if (this.host.writesVideos === true) this.video?.player.captions.write();
    if (this.startsAt !== undefined) void this.video?.player.playFrom(this.startsAt);
    this.startsAt = undefined;
    this.loadImages();
  }

  /** A video is spoken in the language the article was first written in (ADR-0179 §6). */
  private playable(api: WidgetApi, articleId: string, videoId: string): PlayableVideo {
    const shown = () => (this.open?.body.kind === 'ready' ? this.open.body.video : undefined);
    return playableVideo({
      load: (audioId = videoId) => api.articleVideo(articleId, audioId),
      languages: {
        reads: () => this.open?.language ?? 'es',
        original: () => this.open?.languages?.[0] ?? this.open?.language ?? 'es',
        audios: () => shown()?.audios ?? [],
        captions: () => shown()?.captions ?? [],
        loadCaptions: (id) => api.articleCaptions(articleId, id),
      },
      changed: () => this.host.requestUpdate(),
    });
  }

  /** Loads the images the open article shows, each once. One that fails keeps its words; one that arrives after the article was left is let go. */
  private loadImages(): void {
    const [api, article] = [this.host.api, this.open];
    if (api === undefined || article === undefined || !this.host.isConnected) return;
    for (const imageId of imagesOf(article)) {
      if (this.images.has(imageId)) continue;
      api
        .articleImage(article.id, imageId)
        .then(shownImageOf)
        .then((image) => {
          if (image === undefined) return;
          if (this.open !== article || !this.host.isConnected || this.images.has(imageId)) return releaseImage(image);
          this.images = new Map([...this.images, [imageId, image]]);
          if (image.still !== undefined && wantsLessMotion()) this.paused = new Set([...this.paused, imageId]);
          this.host.requestUpdate();
        })
        .catch(() => undefined);
    }
  }

  /** Lets go of the images, but for the ones that stay on screen. */
  private releaseImages(kept: readonly string[] = []): void {
    for (const [id, image] of this.images) if (!kept.includes(id)) releaseImage(image);
    this.images = new Map([...this.images].filter(([id]) => kept.includes(id)));
    this.paused = new Set([...this.paused].filter((id) => kept.includes(id)));
  }
}
