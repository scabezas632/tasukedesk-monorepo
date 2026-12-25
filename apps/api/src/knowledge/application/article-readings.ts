import type { EventRecorder } from '../../shared/application/event-recorder.js';
import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import { roleIn } from '../../shared/kernel/actor-ref.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import { eventOf } from '../../shared/kernel/event-factory.js';
import type { IdGenerator } from '../../shared/kernel/id-generator.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { latestPerArticle, TICKET_OPENED_AFTER_MS } from '../domain/article-reading.js';
import type { ArticleReading } from '../domain/article-reading.js';
import { ArticleNotAllowedError, ArticleNotFoundError } from '../domain/article.errors.js';
import type { ArticleRepository, ArticleVersionRepository } from '../domain/article.repository.js';
import { offeringTo } from './customer-articles.js';
import type { CustomerArticlesDeps, CustomerQuery } from './customer-articles.js';
import type { KnowledgeAccessPolicy } from './knowledge-access.policy.js';
import type { ArticleReadingStore } from './ports/article-reading.store.js';
import type { KnowledgeProductDirectory } from './ports/knowledge-product.directory.js';
import type { KnowledgeReaderDirectory } from './ports/knowledge-reader.directory.js';

const dayBefore = (at: Date): Date => new Date(at.getTime() - TICKET_OPENED_AFTER_MS);

export interface RecordArticleReadingCommand extends CustomerQuery {
  readonly articleId: string;
  /** Their answer to «¿Resolvió tu consulta?»; absent when they only opened the article. */
  readonly resolved?: boolean | undefined;
}

/**
 * ADR-0170 §4: the customer opened an article offered to them, or said whether it solved their request. What they could not read is the same not found as reading it. The product knows
 * them before anything is kept of them (§10): no reading is ever left of somebody its administrator cannot find to erase it.
 */
export class RecordArticleReading {
  constructor(
    private readonly deps: Pick<CustomerArticlesDeps, 'articles' | 'customers' | 'settings' | 'clock'> & {
      readonly readers: KnowledgeReaderDirectory;
      readonly readings: Pick<ArticleReadingStore, 'record'>;
      readonly ids: IdGenerator;
    },
  ) {}

  async execute({ articleId, resolved, ...query }: RecordArticleReadingCommand): Promise<Result<void, ArticleNotFoundError>> {
    const source = await offeringTo(this.deps, query);
    if (source.isNone() || query.actor.type !== 'CONTACT') return Err(new ArticleNotFoundError());
    const { productId } = source.unwrap();
    const found = await this.deps.articles.findById(articleId);
    const article = found.isSome() ? found.unwrap() : undefined;
    if (article === undefined || article.productId !== productId || !article.isPublished) return Err(new ArticleNotFoundError());
    const { contactId } = query.actor;
    await this.deps.readers.markKnownIn(contactId, productId);
    const at = this.deps.clock.now();
    await this.deps.readings.record({ id: this.deps.ids.next(), productId, contactId, articleId: article.id, at, since: dayBefore(at), resolved });
    return Ok(undefined);
  }
}

/** ADR-0170 §4, §11: a customer opened a ticket, which `knowledge` learns from the event `ticketing` publishes. What they read in the day before it is told next to that ticket. */
export class LinkReadingsToTicket {
  constructor(private readonly readings: Pick<ArticleReadingStore, 'linkTicket'>) {}

  execute({ openedAt, ...ticket }: { readonly ticketId: string; readonly productId: string; readonly contactId: string; readonly openedAt: Date }): Promise<void> {
    return this.readings.linkTicket({ ...ticket, from: dayBefore(openedAt), until: openedAt });
  }
}

export interface ReadBeforeTicket extends ArticleReading {
  /** What it is published with; for an article that is no longer published, what it was published with last. */
  readonly title: string;
  /** Whether the customers still read it: one that is archived opens for nobody but who writes in Dojo. */
  readonly published: boolean;
}

/**
 * ADR-0170 §4: what the customer read before the ticket, for whoever reads the ticket: anybody with a role in Desk in its product (ADR-0063, ADR-0121). A role in Dojo alone never tells
 * of a ticket (§9). It answers nothing, never an error, for a ticket the caller does not read or that does not exist: neither is told from a ticket without readings.
 */
export class ListTicketReadings {
  constructor(private readonly deps: { readonly readings: Pick<ArticleReadingStore, 'ofTicket'>; readonly articles: Pick<ArticleRepository, 'findById'>; readonly versions: Pick<ArticleVersionRepository, 'listOf'> }) {}

  async execute({ actor, ticketId }: { readonly actor: ActorRef; readonly ticketId: string }): Promise<readonly ReadBeforeTicket[]> {
    if (actor.type !== 'AGENT') return [];
    const readings = latestPerArticle((await this.deps.readings.ofTicket(ticketId)).filter(({ productId }) => roleIn(actor, productId).isSome()));
    const told = await Promise.all(readings.map((reading) => this.told(reading)));
    return told.filter((reading) => reading !== undefined);
  }

  private async told({ articleId, readAt, resolved }: ArticleReading): Promise<ReadBeforeTicket | undefined> {
    const article = await this.deps.articles.findById(articleId);
    if (article.isNone()) return undefined;
    const { published } = article.unwrap();
    const title = (published ?? (await this.deps.versions.listOf(articleId))[0])?.content.title;
    return title === undefined ? undefined : { articleId, title, readAt, resolved, published: published !== null };
  }
}

/** ADR-0170 §10: how much the academy keeps of a person, in each product the caller administers. Products that keep nothing are not named. */
export class ListReaderData {
  constructor(private readonly deps: { readonly readings: Pick<ArticleReadingStore, 'countByProduct'>; readonly policy: KnowledgeAccessPolicy }) {}

  async execute({ actor, contactId }: { readonly actor: ActorRef; readonly contactId: string }): Promise<ReadonlyArray<{ readonly productId: string; readonly readings: number }>> {
    const administered = this.deps.policy.productsOf(actor).filter(({ access }) => access === 'ADMIN').map(({ productId }) => productId);
    if (administered.length === 0) return [];
    const counts = await this.deps.readings.countByProduct(contactId, administered);
    return administered.flatMap((productId) => {
      const readings = counts.get(productId);
      return readings === undefined ? [] : [{ productId, readings }];
    });
  }
}

export const READER_ERASED = 'knowledge.reader-erased';

/** ADR-0170 §10: who administers the product erases everything its academy keeps of a person. The trail says who asked, and of whom by id; with nothing to erase there is nothing to tell. */
export class EraseReader {
  constructor(
    private readonly deps: {
      readonly readings: Pick<ArticleReadingStore, 'erase'>;
      /** Whether the product exists in the organization: a role naming a product is not proof of it. */
      readonly products: KnowledgeProductDirectory;
      readonly policy: KnowledgeAccessPolicy;
      readonly events: EventRecorder;
      readonly unitOfWork: UnitOfWork;
      readonly contexts: DomainContextFactory;
    },
  ) {}

  async execute(command: { readonly actor: ActorRef; readonly productId: string; readonly contactId: string; readonly correlationId?: string | undefined }): Promise<Result<void, ArticleNotAllowedError>> {
    const { actor, correlationId } = command;
    const productId = canonicalUuid(command.productId) ?? command.productId;
    if (!this.deps.policy.allows(actor, productId, 'ADMIN') || (await this.deps.products.findMany([productId])).length === 0) return Err(new ArticleNotAllowedError());
    const contactId = canonicalUuid(command.contactId);
    if (contactId === undefined) return Ok(undefined);
    const ctx = this.deps.contexts.create({ actor, correlationId });
    return this.deps.unitOfWork.run(async () => {
      const erased = await this.deps.readings.erase(contactId, productId);
      if (erased > 0) await this.deps.events.record([eventOf(READER_ERASED, { type: 'ArticleReader', id: contactId, productId }, { productId, contactId }, ctx)]);
      return Ok(undefined);
    });
  }
}
