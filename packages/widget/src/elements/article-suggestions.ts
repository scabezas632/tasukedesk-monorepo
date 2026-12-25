import { articleImagesOf, parseArticleMarkdown } from '@tasuke/sdk';
import type { ArticleDocument, ArticleSuggestion } from '@tasuke/sdk';
import type { ReactiveController, ReactiveControllerHost } from 'lit';
import { errorKeyOf } from '../api/error-copy.js';
import type { WidgetApi } from '../api/widget-api.js';
import type { Locale, MessageKey } from '../i18n/messages.js';

/** How long the customer stops writing before the articles are ordered again. */
const PAUSE_MS = 600;
/** Fewer characters say nothing of what the request is about. */
const MIN_TEXT = 3;

/** What the request being written says so far. */
export interface SuggestionQuery {
  readonly aliasId: string | undefined;
  readonly topicId: string | undefined;
  readonly text: string;
}

/** An article open in place of the form: its title and language are known from the list, its words once read. */
export interface OpenArticle {
  readonly id: string;
  readonly title: string;
  readonly language: string;
  readonly aliasId: string | undefined;
  readonly body:
    | { readonly kind: 'loading' }
    | { readonly kind: 'error'; readonly reason: MessageKey }
    /** `document` is missing for a text that does not parse (the API refuses one, so it never should): its words are shown as they are. */
    | { readonly kind: 'ready'; readonly text: string; readonly document: ArticleDocument | undefined };
}

interface SuggestionsHost extends ReactiveControllerHost {
  readonly api: WidgetApi | undefined;
  readonly language: Locale;
  readonly isConnected: boolean;
}

/**
 * The articles offered while a request is written (ADR-0170 §4), and the one that is open. It follows what the form says: a topic is asked for at once, the words
 * after a pause, and only the latest question's answer lands. Nothing here ever holds the form: a read that fails says nothing.
 */
export class ArticleSuggestions implements ReactiveController {
  items: readonly ArticleSuggestion[] = [];
  /** The field that brought them, and so where they are drawn: the words bring them under the message, or what is being written would move. */
  place: 'topic' | 'message' = 'topic';
  open: OpenArticle | undefined;
  /** The images of the open article that arrived, as object URLs. */
  images: ReadonlyMap<string, string> = new Map();

  private readonly host: SuggestionsHost;
  /** What was last asked for, or is about to be: a render that changes none of it asks for nothing. */
  private asked = '';
  private about = '';
  private aliasId: string | undefined;
  private request = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  /** The articles the API counted as shown for the request being written: one that comes back is not another. */
  private readonly counted = new Set<string>();
  /** What the API was told of the open article, one thing after another: an answer never arrives before the opening it answers. */
  private told: Promise<unknown> = Promise.resolve();

  constructor(host: SuggestionsHost) {
    this.host = host;
    host.addController(this);
  }

  hostConnected(): void {
    this.loadImages(); // back on the page: the images it let go are loaded again
  }

  hostDisconnected(): void {
    clearTimeout(this.timer);
    this.releaseImages();
  }

  /** Follows the form; `undefined` while its product offers no articles, or nothing is being written. Called on every update of the host. */
  follow(query: SuggestionQuery | undefined): void {
    const text = query === undefined || query.text.trim().length < MIN_TEXT ? '' : query.text.trim();
    const chosen = query?.topicId !== undefined || query?.aliasId !== undefined;
    const about = query === undefined || (!chosen && text === '') ? '' : JSON.stringify([query.aliasId, query.topicId]);
    const asked = about === '' ? '' : JSON.stringify([about, text, this.host.language]);
    if (asked === this.asked) return;
    const sameTopic = about === this.about;
    if (query?.aliasId !== this.aliasId) this.items = []; // another alias may be another product, where those of the last one cannot be read
    this.asked = asked;
    this.about = about;
    this.aliasId = query?.aliasId;
    clearTimeout(this.timer);
    if (query === undefined || about === '') {
      this.request += 1; // an answer on its way is for a request no longer being written
      this.items = [];
      return;
    }
    const ask = (): void => void this.ask({ ...query, text }, sameTopic, chosen);
    if (sameTopic || !chosen) this.timer = setTimeout(ask, PAUSE_MS);
    else ask();
  }

  private async ask(query: SuggestionQuery, sameTopic: boolean, chosen: boolean): Promise<void> {
    const api = this.host.api;
    if (api === undefined) return;
    const request = (this.request += 1);
    const { aliasId, topicId, text } = query;
    let items: readonly ArticleSuggestion[];
    try {
      items = await api.suggestArticles({
        language: this.host.language,
        ...(aliasId === undefined ? {} : { aliasId }),
        ...(topicId === undefined ? {} : { topicId }),
        ...(text === '' ? {} : { text }),
      });
    } catch {
      items = sameTopic ? this.items : []; // those of the topic still help; those of another topic do not
    }
    if (request !== this.request) return;
    if (!sameTopic) this.place = chosen ? 'topic' : 'message';
    else if (this.items.length === 0) this.place = 'message';
    this.items = items;
    this.count(api, aliasId);
    this.host.requestUpdate();
  }

  /** Tells the API which of the articles this request had not been shown yet (ADR-0170 §4). Nothing waits for it and a failure says nothing. */
  private count(api: WidgetApi, aliasId: string | undefined): void {
    const shown = this.items.map(({ id }) => id).filter((id) => !this.counted.has(id));
    if (shown.length === 0) return;
    for (const id of shown) this.counted.add(id);
    api.countShownArticles(shown, aliasId).catch(() => undefined);
  }

  /** Opens one of the articles offered. */
  read(suggestion: ArticleSuggestion, aliasId: string | undefined): void {
    this.show({ id: suggestion.id, title: suggestion.title, language: suggestion.language, aliasId, body: { kind: 'loading' } });
    void this.load();
  }

  /** Reads the open article again, after a failure. */
  retry(): void {
    if (this.open === undefined) return;
    this.show({ ...this.open, body: { kind: 'loading' } });
    void this.load();
  }

  /** The customer answered «¿Resolvió tu consulta?». Leaving without an answer tells nothing: it is never taken for a yes. */
  answer(resolved: boolean): void {
    this.tell(resolved);
  }

  /** Tells the API what was read (ADR-0170 §4). It is for the agent who answers next, so nothing waits for it and a failure says nothing. */
  private tell(resolved?: boolean): void {
    const [api, article] = [this.host.api, this.open];
    if (api === undefined || article?.body.kind !== 'ready') return;
    this.told = this.told.then(() => api.recordArticleReading(article.id, article.aliasId, resolved)).catch(() => undefined);
  }

  /** Leaves the open article. The articles offered stay as they were. */
  close(): void {
    this.show(undefined);
  }

  /** Forgets those offered, as for another product or another request. An open article is the form's to leave: it says so to who follows it. */
  reset(): void {
    this.counted.clear();
    this.follow(undefined);
  }

  private show(article: OpenArticle | undefined): void {
    this.releaseImages();
    this.open = article;
    this.host.requestUpdate();
  }

  private async load(): Promise<void> {
    const [api, reading] = [this.host.api, this.open];
    if (api === undefined || reading === undefined) return;
    let next: OpenArticle;
    try {
      const { title, language, text } = await api.article(reading.id, reading.aliasId);
      const parsed = parseArticleMarkdown(text);
      next = { ...reading, title, language, body: { kind: 'ready', text, document: parsed.ok ? parsed.document : undefined } };
    } catch (error) {
      next = { ...reading, body: { kind: 'error', reason: errorKeyOf(error) } };
    }
    if (this.open !== reading) return; // the customer went on
    this.show(next);
    this.tell();
    this.loadImages();
  }

  /** Loads the images the open article shows, each once. One that fails keeps its words; one that arrives after the article was left is never turned into an address. */
  private loadImages(): void {
    const [api, article] = [this.host.api, this.open];
    if (api === undefined || article?.body.kind !== 'ready' || article.body.document === undefined || !this.host.isConnected) return;
    for (const imageId of articleImagesOf(article.body.document)) {
      if (this.images.has(imageId)) continue;
      api.articleImage(imageId, article.aliasId).then(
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
