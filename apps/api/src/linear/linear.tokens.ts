export const LINEAR_CONNECTION_REPOSITORY = Symbol('LinearConnectionRepository');
export const LINEAR_CONNECTION_ATTEMPTS = Symbol('LinearConnectionAttemptStore');
export const LINEAR_AUTHORIZER = Symbol('LinearAuthorizer');
export const LINEAR_CONNECTION_DEPS = Symbol('LinearConnectionDeps');
/** `LinearAccessTokens`: a valid access token of the organization, for the sync tasks of ADR-0124. */
export const LINEAR_ACCESS_TOKENS = Symbol('LinearAccessTokens');
/** `LinearDirectory`: the teams, projects and workflow states of the connected workspace, over Linear's GraphQL API. */
export const LINEAR_DIRECTORY = Symbol('LinearDirectory');
export const LINEAR_LOOKUPS_DEPS = Symbol('LinearLookupsDeps');
/** `LinearProductLinkRepository`: the Linear link of each product (`linear_product_links`). */
export const LINEAR_PRODUCT_LINK_REPOSITORY = Symbol('LinearProductLinkRepository');
export const LINEAR_PRODUCT_LINK_DEPS = Symbol('LinearProductLinkDeps');
/** `LinearTicketIssueRepository`: the Linear issue of each ticket (`linear_ticket_issues`, ADR-0124 §2). */
export const LINEAR_TICKET_ISSUE_REPOSITORY = Symbol('LinearTicketIssueRepository');
/** `LinearIssues`: creating issues and pinning links over Linear's GraphQL API. */
export const LINEAR_ISSUES = Symbol('LinearIssues');
export const LINEAR_TICKET_OPENED_EVENTS = Symbol('LinearTicketOpenedHandler');
export const LINEAR_ISSUE_TASKS = Symbol('LinearIssueTaskHandler');
/** `LinearTicketAccess`: who may read a ticket's Linear issue and ask for one, decided by the ticketing context. */
export const LINEAR_TICKET_ACCESS = Symbol('LinearTicketAccess');
/** `LinearCommentLinkRepository`: which message each Linear comment is, both ways (`linear_comment_links`, ADR-0124 §4, §5). */
export const LINEAR_COMMENT_LINK_REPOSITORY = Symbol('LinearCommentLinkRepository');
export const LINEAR_MESSAGE_EVENTS = Symbol('LinearMessageEventsHandler');
/** `LinearCommentRefusalRepository`: the comments of Linear that did not enter a ticket, and Tasuke's notice of each (`linear_comment_refusals`, ADR-0124 §3). */
export const LINEAR_COMMENT_REFUSAL_REPOSITORY = Symbol('LinearCommentRefusalRepository');
export const LINEAR_COMMENT_TASKS = Symbol('LinearCommentTaskHandler');
/** `LinearWorkspaceTenants`: which organization each Linear workspace is connected to (`linear_workspace_tenants`, unscoped, ADR-0124 §7). */
export const LINEAR_WORKSPACE_TENANTS = Symbol('LinearWorkspaceTenants');
/** `LinearWebhookDeliveries`: the inbox of Linear's webhooks (`linear_webhook_deliveries`, ADR-0124 §7). */
export const LINEAR_WEBHOOK_DELIVERIES = Symbol('LinearWebhookDeliveries');
/** ADR-0124 §6: the changes of issues' states Tasuke acted on, one per change. */
export const LINEAR_ISSUE_STATE_CHANGES = Symbol('LinearIssueStateChanges');
/** `LinearWebhookGate`: the checks of a delivery before the inbox (ADR-0124 §7). */
export const LINEAR_WEBHOOK_GATE = Symbol('LinearWebhookGate');
/** An `AppLogger` for `LinearWebhooksController`, optional: not provided in the app, where it logs through Nest's logger. */
export const LINEAR_WEBHOOKS_LOGGER = Symbol('LinearWebhooksLogger');
/** `LinearWebhookTaskHandler`: runs `linear.process-webhook`, the work of one accepted delivery (ADR-0124 §7); plural as its siblings' tokens. */
export const LINEAR_WEBHOOK_TASKS = Symbol('LinearWebhookTaskHandler');

/** ADR-0124 §6: the consumer of a ticket's status changes and the handler of the task that pushes it to the issue. */
export const LINEAR_STATUS_EVENTS = Symbol('LinearTicketStatusEventsHandler');
export const LINEAR_ISSUE_STATE_TASKS = Symbol('LinearIssueStateTaskHandler');

/** ADR-0124 §8: the consumer of a ticket's move to another product and the handler of the task that leaves the old issue its last comment. */
export const LINEAR_TICKET_MOVED_EVENTS = Symbol('LinearTicketMovedHandler');
export const LINEAR_MOVE_NOTICE_TASKS = Symbol('LinearMoveNoticeTaskHandler');
