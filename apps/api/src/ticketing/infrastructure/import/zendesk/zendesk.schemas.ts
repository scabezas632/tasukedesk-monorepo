import { z } from 'zod';

// The wire shapes of the Zendesk Support API the importer reads (ADR-0078 «Lo verificado de Zendesk»). `z.object` strips what is not declared, so a field
// Zendesk adds never reaches the importer; what the documentation does not promise is optional or nullable. Ids are integers at Zendesk.

/**
 * Zod 4's `int` takes safe integers only, so the decimal text of an id is always one Tasuke keeps namespaced (`zendesk:<id>`) for a ticket, a comment and a
 * file (ADR-0109 §1); a larger number would read `1e+21`.
 */
const id = z.number().int();
const timestamp = z.iso.datetime({ offset: true });
/** Cursor pagination of the Support API: `links.next` is an absolute URL, `meta.has_more` says whether to follow it. */
const cursorPage = { meta: z.object({ has_more: z.boolean().optional() }).optional(), links: z.object({ next: z.string().nullish() }).optional() };

export const zendeskTicketSchema = z.object({
  id,
  /** new | open | pending | hold | solved | closed, and `deleted` in the export (unverified: modelled as any string, filtered by the source). */
  status: z.string(),
  custom_status_id: id.nullish(),
  brand_id: id.nullish(),
  group_id: id.nullish(),
  requester_id: id.nullish(),
  assignee_id: id.nullish(),
  subject: z.string().nullish(),
  priority: z.string().nullish(),
  created_at: timestamp,
  updated_at: timestamp,
});
export type ZendeskTicket = z.infer<typeof zendeskTicketSchema>;

/** `GET /api/v2/tickets/{id}.json` (unverified for archived tickets: ADR-0079 «Verificación pendiente»). */
export const ticketSchema = z.object({ ticket: zendeskTicketSchema });

export const incrementalTicketsSchema = z.object({
  tickets: z.array(zendeskTicketSchema),
  after_cursor: z.string().nullish(),
  end_of_stream: z.boolean(),
});

const attachmentSchema = z.object({
  id,
  file_name: z.string(),
  content_type: z.string().nullish(),
  size: z.number().int().nonnegative(),
  content_url: z.string(),
  /** The same file at the account's host-mapped domain; an `<img>` of `html_body` may point at either (ADR-0105 §4, unverified). */
  mapped_content_url: z.string().nullish(),
  /** An image pasted in the comment's text, listed only with `include_inline_images` (ADR-0105 §3). */
  inline: z.boolean().nullish(),
});

export const zendeskCommentSchema = z.object({
  id,
  public: z.boolean(),
  author_id: id,
  /** Text with markdown, not HTML (ADR-0105 «Lo verificado de Zendesk»); `html_body` is the HTML and `plain_body` the plain text. */
  body: z.string().nullish(),
  html_body: z.string().nullish(),
  plain_body: z.string().nullish(),
  created_at: timestamp,
  attachments: z.array(attachmentSchema).nullish(),
});
export type ZendeskComment = z.infer<typeof zendeskCommentSchema>;

export const commentsPageSchema = z.object({ comments: z.array(zendeskCommentSchema), ...cursorPage });

/** One e-mail Zendesk sent: `message_id` is the value of its Message-Id header, with the comment that produced it. */
export const emailNotificationsPageSchema = z.object({
  email_notifications: z.array(z.object({ message_id: z.string().nullish(), comment_id: id.nullish() })),
  ...cursorPage,
});

export const zendeskUserSchema = z.object({ id, name: z.string().nullish(), email: z.string().nullish(), role: z.string().nullish() });
export type ZendeskUser = z.infer<typeof zendeskUserSchema>;
export const usersSchema = z.object({ users: z.array(zendeskUserSchema) });

/** Only the count matters (the report, ADR-0078 «Preguntas abiertas» 4); `count` when Zendesk gives it, the listed items otherwise. */
export const sideConversationsSchema = z.object({ side_conversations: z.array(z.unknown()).optional(), count: z.number().int().nonnegative().optional() });

// ADR-0079 §2-3, all unverified (ADR-0079 «Verificación pendiente»): loose objects, so whatever Zendesk adds is tolerated; only what the connection reads is
// declared, and what the documentation does not promise is optional.

/** `GET /api/v2/users/me.json`: the user of the token. Without authentication Zendesk is documented to answer an anonymous user (`id: null`). */
export const meSchema = z.looseObject({ user: z.looseObject({ id: id.nullish(), role: z.string().nullish() }) });
export type ZendeskMe = z.infer<typeof meSchema>['user'];

/** An id of a catalog entry as the mapping file writes it (digits), whether Zendesk sends it as a number or a string. */
const catalogId = z.union([id.nonnegative(), z.string().regex(/^\d{1,20}$/)]).transform(String);
/** Either pagination of the Support API: cursor (`links.next`, `meta.has_more`) or offset (`next_page`, an absolute URL or null). */
const anyPage = { ...cursorPage, next_page: z.string().nullish() };

export const brandsPageSchema = z.looseObject({ brands: z.array(z.looseObject({ id: catalogId, name: z.string(), active: z.boolean().nullish() })), ...anyPage });
export const groupsPageSchema = z.looseObject({ groups: z.array(z.looseObject({ id: catalogId, name: z.string(), deleted: z.boolean().nullish() })), ...anyPage });
/** A custom status has labels instead of a name: the agent's label is the one the mapping editor shows. */
export const customStatusesPageSchema = z.looseObject({
  custom_statuses: z.array(
    z.looseObject({ id: catalogId, agent_label: z.string().nullish(), name: z.string().nullish(), active: z.boolean().nullish(), status_category: z.string().nullish() }),
  ),
  ...anyPage,
});
export type ZendeskBrand = z.infer<typeof brandsPageSchema>['brands'][number];
export type ZendeskGroup = z.infer<typeof groupsPageSchema>['groups'][number];
export type ZendeskCustomStatus = z.infer<typeof customStatusesPageSchema>['custom_statuses'][number];
