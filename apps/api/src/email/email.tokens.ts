export const SUPPORT_MAILBOX_MODEL = Symbol('SupportMailboxModel');
export const SUPPORT_MAILBOX_REPOSITORY = Symbol('SupportMailboxRepository');
/** The addresses of every mailbox of the installation, in the global directory (ADR-0048 §3). */
export const MAILBOX_ADDRESS_DIRECTORY = Symbol('MailboxAddressDirectory');
/** The `Mailbox` port: the Gmail adapter (ADR-0048 §1-2). */
export const MAILBOX = Symbol('Mailbox');
export const GOOGLE_OAUTH_CLIENT = Symbol('GoogleOAuthClient');
export const MAILBOX_AUTHORIZER = Symbol('MailboxAuthorizer');
export const MAILBOX_CONNECTION_ATTEMPTS = Symbol('MailboxConnectionAttemptStore');
/** What the connection use cases share (`MailboxConnectionDeps`). */
export const MAILBOX_CONNECTION_DEPS = Symbol('MailboxConnectionDeps');
/** Where the poller of each mailbox is (`MailboxCursorStore`). */
export const MAILBOX_CURSORS = Symbol('MailboxCursorStore');
/** `MongoMailboxGauges`, registered as the mailbox gauge of the operational metrics (SP-14). */
export const MAILBOX_GAUGES = Symbol('MailboxGauges');
