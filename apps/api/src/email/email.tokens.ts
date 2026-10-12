export const SUPPORT_MAILBOX_MODEL = Symbol('SupportMailboxModel');
export const SUPPORT_MAILBOX_REPOSITORY = Symbol('SupportMailboxRepository');
/** The addresses of every mailbox of the installation, in the global directory (ADR-0048 §3). */
export const MAILBOX_ADDRESS_DIRECTORY = Symbol('MailboxAddressDirectory');
/** The `Mailbox` port: the Gmail adapter (ADR-0048 §1-2). */
export const MAILBOX = Symbol('Mailbox');
export const GOOGLE_OAUTH_CLIENT = Symbol('GoogleOAuthClient');
