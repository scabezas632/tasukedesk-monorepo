import type { StatusCategory } from '../../../shared/kernel/status-category.js';
import type { LinkMark } from '../../domain/message.js';
import type { ImportSystem } from '../../domain/ticket-vocabulary.js';

/**
 * Who wrote a comment in the source help desk (ADR-0078 §3-§4): one of its end users (the requester or anybody else) or one of its agents, by address when the
 * source knows it and by the name it showed. PERSONAL DATA: the address and the name.
 */
export interface ImportedCommentAuthor {
  readonly kind: 'END_USER' | 'AGENT';
  readonly email?: string;
  readonly name: string;
}

/**
 * A file of a comment as the source describes it (ADR-0078 §8): its id there (what `ImportAttachmentSource` downloads it by), its name, the type and size the
 * source declares. Data only: the type stored is the one its bytes show (ADR-0049 §3). PERSONAL DATA: the file name.
 */
export interface ImportedAttachmentRef {
  readonly sourceId: string;
  readonly fileName: string;
  readonly contentType: string;
  readonly size: number;
  /**
   * ADR-0105 §3, ADR-0106 §3: an image pasted in the comment's text, which the source lists only since ADR-0105: the only files a re-sync downloads, because
   * an import before it brought every other file. Absent for any other file.
   */
  readonly inline?: boolean;
}

/**
 * A piece of the text of a comment in reading order (ADR-0105 §4): text as the customer wrote it; an image pasted there, named by the `sourceId` of one of
 * the comment's `attachments` and with the text it reads as (never empty when the source has one); or a link, its text on one line and its `http`/`https`
 * address (ADR-0108 §5). PERSONAL DATA: the text, the alt and the address.
 */
export type ImportedBodyPart =
  | { readonly kind: 'TEXT'; readonly text: string }
  | { readonly kind: 'IMAGE'; readonly sourceId: string; readonly alt: string }
  | { readonly kind: 'LINK'; readonly text: string; readonly href: string };

/**
 * One comment of a ticket of the source help desk, normalized by its adapter: its id there, whether the customer saw it, its author, its text, when it was
 * written, the `Message-ID`s of the e-mails the source sent with it (ADR-0078 §7; empty when there are none) and its files (empty when none). A comment with
 * files may have no text. PERSONAL DATA: the body and the file names.
 */
export interface ImportedCommentRecord {
  readonly sourceId: string;
  readonly public: boolean;
  readonly author: ImportedCommentAuthor;
  readonly body: string;
  /**
   * ADR-0105 §4: where its images stood in its text, present only when the source says it for at least one of its files. `body` is then the text of these
   * same parts without the images, each link as its text and its address (` [url]`), so a message that cannot show them, and the ticket's excerpt, read the
   * same text.
   */
  readonly layout?: readonly ImportedBodyPart[];
  /** ADR-0108 §5: where the links of `body` stand, as the source's HTML confirms them; absent when none does. PERSONAL DATA, like the body. */
  readonly links?: readonly LinkMark[];
  readonly createdAt: Date;
  readonly notificationMessageIds: readonly string[];
  readonly attachments: readonly ImportedAttachmentRef[];
}

/**
 * A ticket of another help desk as its import adapter hands it over (ADR-0078 §1, §3), whatever the help desk: the source and the ticket's id there, the
 * product and owner team the mapping file resolved it to (the product's help desk when none), its status category (and the status the mapping chose, if any), subject and priority in Tasuke's
 * vocabulary, its requester and assignee by address, its history (creation, last change of status, comments in the order they were written) and how many side
 * conversations it had, which only the report counts (§ «Preguntas abiertas» 4). PERSONAL DATA: the subject, the addresses and the names.
 */
export interface ImportedTicketRecord {
  readonly system: ImportSystem;
  readonly sourceId: string;
  readonly productId: string;
  /** The team the mapping file chose; absent when it chose none, and then the product's help desk owns the ticket (ADR-0025). */
  readonly ownerTeamId?: string;
  readonly statusCategory: StatusCategory;
  readonly statusId?: string;
  readonly subject: string | null;
  readonly priority: string;
  /** The product's support mailbox the mapping file chose (its address or an alias): the one the ticket's replies leave from (§6). Never a customer's address. */
  readonly mailboxAddress: string;
  /** Without an address the ticket cannot be answered by e-mail, so it is not imported (§2). */
  readonly requester: { readonly email?: string; readonly name: string };
  readonly assigneeEmail?: string;
  readonly createdAt: Date;
  readonly statusChangedAt: Date;
  readonly comments: readonly ImportedCommentRecord[];
  readonly sideConversationCount: number;
  /**
   * Handed over only to refresh a ticket imported before (ADR-0078 §1, §10): solved or closed in the source, which a pass without them reads only for the
   * tickets an earlier pass brought. When none was imported nothing is created.
   */
  readonly onlyIfImported?: boolean;
}
