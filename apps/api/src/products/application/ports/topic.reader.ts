/** What a PRODUCT_ADMIN reads of a topic (ADR-0017, ADR-0020): its name, and whether it was archived (a topic in use is archived, never deleted). */
export interface TopicRow {
  readonly id: string;
  readonly productId: string;
  readonly name: string;
  readonly archived: boolean;
}

export interface TopicListCriteria {
  /** The topics of this product. */
  readonly productId: string;
  /** Where the previous page ended: the id of its last row; the first page has none. */
  readonly after?: string;
  /** The most rows to answer, newest first. */
  readonly limit: number;
}

/**
 * The read side of the topics (docs/04 "Administración de la configuración"): a listing is a read with its own filter and projection, never a load of every aggregate. The
 * order is the id of the topic, newest first (UUIDv7 is the order of creation, which no write changes), so a page is the same page whatever happens to the topics meanwhile.
 */
export interface TopicReader {
  /** At most `limit` rows of the product, archived ones included, with ids older than `after` when it is given. An id that is not an id answers nothing. */
  page(criteria: TopicListCriteria): Promise<readonly TopicRow[]>;
}
