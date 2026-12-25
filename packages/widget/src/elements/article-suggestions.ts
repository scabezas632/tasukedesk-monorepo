import type { OfferedArticle } from '@tasuke/sdk';
import type { ReactiveController, ReactiveControllerHost } from 'lit';
import type { WidgetApi } from '../api/widget-api.js';
import type { Locale } from '../i18n/messages.js';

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

interface SuggestionsHost extends ReactiveControllerHost {
  readonly api: WidgetApi | undefined;
  readonly language: Locale;
}

/**
 * The articles offered while a request is written (ADR-0170 §4). It follows what the form says: a topic is asked for at once, the words after a pause, and only the
 * latest question's answer lands. Nothing here ever holds the form: a read that fails says nothing.
 */
export class ArticleSuggestions implements ReactiveController {
  items: readonly OfferedArticle[] = [];
  /** The field that brought them, and so where they are drawn: the words bring them under the message, or what is being written would move. */
  place: 'topic' | 'message' = 'topic';

  private readonly host: SuggestionsHost;
  /** What was last asked for, or is about to be: a render that changes none of it asks for nothing. */
  private asked = '';
  private about = '';
  private aliasId: string | undefined;
  private request = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  /** The articles the API counted as shown for the request being written: one that comes back is not another. */
  private readonly counted = new Set<string>();

  constructor(host: SuggestionsHost) {
    this.host = host;
    host.addController(this);
  }

  hostDisconnected(): void {
    clearTimeout(this.timer);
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
    let items: readonly OfferedArticle[];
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

  /** Forgets those offered, as for another product or another request. */
  reset(): void {
    this.counted.clear();
    this.follow(undefined);
  }
}
