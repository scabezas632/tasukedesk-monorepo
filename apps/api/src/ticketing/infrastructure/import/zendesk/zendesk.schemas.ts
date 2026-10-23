import { z } from 'zod';

// The wire shapes of the Zendesk Support API the importer reads (ADR-0078 «Lo verificado de Zendesk»). `z.object` strips what is not declared, so a field
// Zendesk adds never reaches the importer; what the documentation does not promise is optional or nullable. Ids are integers at Zendesk.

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
});

export const zendeskCommentSchema = z.object({
  id,
  public: z.boolean(),
  author_id: id,
  body: z.string().nullish(),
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

// ADR-0079 §2, unverified (ADR-0079 «Verificación pendiente»): a loose object, so whatever Zendesk adds is tolerated; only what the connection reads is
// declared, and what the documentation does not promise is optional.

/** `GET /api/v2/users/me.json`: the user of the token. Without authentication Zendesk is documented to answer an anonymous user (`id: null`). */
export const meSchema = z.looseObject({ user: z.looseObject({ id: id.nullish(), role: z.string().nullish() }) });
export type ZendeskMe = z.infer<typeof meSchema>['user'];
