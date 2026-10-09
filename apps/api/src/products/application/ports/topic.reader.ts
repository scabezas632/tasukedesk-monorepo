/** What an agent with a role in the product reads of a topic (ADR-0038, ADR-0042): its name, where it hangs in the tree, and whether it was archived (a topic in use is archived, never deleted). */
export interface TopicRow {
  readonly id: string;
  readonly productId: string;
  /** `null` for a root topic. */
  readonly parentTopicId: string | null;
  /** Its level in the tree: 1 for a root, at most `MAX_TOPIC_DEPTH`. */
  readonly depth: number;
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
 * The read side of the topics (docs/04 "Administración de la configuración"): a listing is a read with its own projection, never a use of the aggregate. The topics of a
 * product are one small document (ADR-0042: tens or a few hundred topics), so a page is cut from it. The order is the id of the topic, newest first (UUIDv7 is the order of
 * creation, which no write changes), so a page is the same page whatever happens to the topics meanwhile.
 */
export interface TopicReader {
  /** At most `limit` rows of the product, archived ones included, with ids older than `after` when it is given. An id that is not an id answers nothing. */
  page(criteria: TopicListCriteria): Promise<readonly TopicRow[]>;
  /** The ACTIVE topics of the product, the whole tree (a few hundred at most, ADR-0042), each with its parent and depth: what a customer may choose from. An id that is not one answers nothing. */
  activeOfProduct(productId: string): Promise<readonly TopicRow[]>;
}
