import { articleImagesOf, parseArticleMarkdown } from '@tasuke/sdk';
import type { ArticleBlock, ArticleCompletion, ArticleDocument, ArticleVideoLength, CustomerArticle, OfferedArticle, OfferedExam, RecordArticleReadingRequestPlace } from '@tasuke/sdk';
import type { ReactiveController, ReactiveControllerHost } from 'lit';
import { errorKeyOf } from '../api/error-copy.js';
import type { WidgetApi } from '../api/widget-api.js';
import type { MessageKey } from '../i18n/messages.js';
import { shownVideo } from './article-video.js';
import type { ShownVideo } from './article-video.js';

/** Detail of `tasuke:article-opened` and `tasuke:article-closed` (ADR-0170 §4): the article the customer reads, never what they wrote. */
export interface ArticleReadDetail {
  readonly articleId: string;
}

/** What is known of an article before it is read: all of it when it was offered, its id alone when the page names it. */
export type ArticleToRead = Pick<OfferedArticle, 'id'> & Partial<Pick<OfferedArticle, 'title' | 'language'>>;

/** The article open, in place of what offered it. */
export interface OpenArticle extends ArticleToRead {
  readonly body:
    | { readonly kind: 'loading' }
    | { readonly kind: 'error'; readonly reason: MessageKey }
    /**
     * `number`: the publication this is. `document` is missing for a text that does not parse (the API refuses one, so it never should): its words are shown as they are.
     * `videos`: how long each one is.
     */
    | { readonly kind: 'ready'; readonly number: number; readonly text: string; readonly document: ArticleDocument | undefined; readonly videos: readonly ArticleVideoLength[] };
}

interface ReaderHost extends ReactiveControllerHost {
  readonly api: WidgetApi | undefined;
  readonly isConnected: boolean;
}

/** The id may come from the address of the page, which anyone can write: what cannot be one is never asked for. */
const ARTICLE_ID = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;

/** The article a customer reads (ADR-0170): its words, its images, its videos and what the API is told of it. `place` says where they read it, and so which question they answer. */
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
  /** The images of the open article that arrived, as object URLs. */
  images: ReadonlyMap<string, string> = new Map();
  /** The videos of the open article, by the block that shows each. */
  videos: ReadonlyMap<ArticleBlock, ShownVideo> = new Map();

  private readonly host: ReaderHost;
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

  read(article: ArticleToRead): void {
    this.begin(article);
    void this.load();
  }

  private begin({ id, title, language }: ArticleToRead): void {
    this.answered = undefined;
    this.completion = null;
    this.exam = null;
    this.givesCertificate = false;
    this.section = null;
    this.show({ id, ...(title === undefined ? {} : { title }), ...(language === undefined ? {} : { language }), body: { kind: 'loading' } });
  }

  /** Reads the open article again, after a failure. */
  async retry(): Promise<void> {
    if (this.open === undefined) return;
    this.begin(this.open);
    await this.load();
  }

  /** The customer said whether the article helped, or changed their mind. Leaving without an answer tells nothing: it is never taken for a yes. */
  answer(resolved: boolean): void {
    if (this.answered === resolved) return;
    this.answered = resolved;
    this.tell(resolved);
    this.host.requestUpdate();
  }

  close(): void {
    this.show(undefined);
  }

  /** Tells the API what was read (ADR-0170 §4). Nothing waits for it and a failure says nothing. */
  private tell(resolved?: boolean): void {
    const [api, article] = [this.host.api, this.open];
    if (api === undefined || article?.body.kind !== 'ready') return;
    this.told = this.told.then(() => api.recordArticleReading(article.id, this.place, resolved)).catch(() => undefined);
  }

  private show(article: OpenArticle | undefined): void {
    this.releaseImages();
    for (const { player } of this.videos.values()) player.stop();
    this.videos = new Map();
    this.open = article;
    this.host.requestUpdate();
  }

  private async load(): Promise<void> {
    const [api, reading] = [this.host.api, this.open];
    if (api === undefined || reading === undefined) return;
    if (!ARTICLE_ID.test(reading.id)) return this.show({ ...reading, body: { kind: 'error', reason: 'errors.ARTICLE_NOT_FOUND' } });
    let next: OpenArticle;
    let progress: Pick<ArticleReader, 'completion' | 'exam' | 'givesCertificate' | 'section'> = { completion: null, exam: null, givesCertificate: false, section: null };
    try {
      const { title, language, text, number, completion, exam, givesCertificate, videos, section } = await api.article(reading.id);
      const parsed = parseArticleMarkdown(text);
      next = { ...reading, title, language, body: { kind: 'ready', number, text, document: parsed.ok ? parsed.document : undefined, videos } };
      progress = { completion, exam, givesCertificate, section: section ?? null }; // an API before this one says nothing of it
    } catch (error) {
      next = { ...reading, body: { kind: 'error', reason: errorKeyOf(error) } };
    }
    if (this.open !== reading) return; // the customer went on
    ({ completion: this.completion, exam: this.exam, givesCertificate: this.givesCertificate, section: this.section } = progress);
    this.show(next);
    this.videos = this.videosOf(api, next);
    this.tell();
    this.loadImages();
  }

  /** Nothing of a video is requested until the customer asks for it. */
  private videosOf(api: WidgetApi, { id, body }: OpenArticle): ReadonlyMap<ArticleBlock, ShownVideo> {
    const blocks = body.kind === 'ready' ? (body.document?.blocks ?? []) : [];
    return new Map(blocks.flatMap((block) => (block.type === 'video' ? [[block, shownVideo(() => api.articleVideo(id, block.videoId), () => this.host.requestUpdate())]] : [])));
  }

  /** Loads the images the open article shows, each once. One that fails keeps its words; one that arrives after the article was left is never turned into an address. */
  private loadImages(): void {
    const [api, article] = [this.host.api, this.open];
    if (api === undefined || article?.body.kind !== 'ready' || article.body.document === undefined || !this.host.isConnected) return;
    for (const imageId of articleImagesOf(article.body.document)) {
      if (this.images.has(imageId)) continue;
      api.articleImage(article.id, imageId).then(
        (blob) => {
          if (this.open !== article || !this.host.isConnected || this.images.has(imageId)) return;
          this.images = new Map([...this.images, [imageId, URL.createObjectURL(blob)]]);
          this.host.requestUpdate();
        },
        () => undefined,
      );
    }
  }

  private releaseImages(): void {
    for (const url of this.images.values()) URL.revokeObjectURL(url);
    this.images = new Map();
  }
}
