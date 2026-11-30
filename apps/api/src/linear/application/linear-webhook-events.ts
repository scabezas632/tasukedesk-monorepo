/** What a Linear data-change webhook did to its entity (linear.app/developers/webhooks: `action`). */
export type LinearChangeAction = 'create' | 'update' | 'remove';

/** ADR-0124 §7: the installation's OAuth app was de-authorized from the workspace (Linear's «OAuthApp revoked» event). */
export interface LinearAppRevoked {
  readonly kind: 'APP_REVOKED';
}

/**
 * Who made a change, as the webhook's `actor` names it (schema `EntityActorWebhookPayload`: User, OauthClient, Integration or ExternalUser, each with a free
 * `type`). `USER`: a user of the workspace, a person or an app's user (only Linear says which, ADR-0124 §3). `EXTERNAL_USER`: a person without a Linear account.
 * `APP`: an OAuth client or an integration (no person). `NONE`: Linear named nobody. `UNKNOWN`: a kind Tasuke does not know, which changes nothing.
 */
export type LinearChangeActor =
  | { readonly kind: 'USER'; readonly userId: string }
  | { readonly kind: 'EXTERNAL_USER' }
  | { readonly kind: 'APP' }
  | { readonly kind: 'NONE' }
  | { readonly kind: 'UNKNOWN' };

/** An issue of the workspace changed: what the status sync (ADR-0124 §6) reads of it. */
export interface LinearIssueChange {
  readonly kind: 'ISSUE';
  readonly action: LinearChangeAction;
  readonly issueId: string;
  readonly teamId: string;
  readonly stateId: string;
  /** The type of the issue's workflow state (`triage`, `backlog`, `unstarted`, `started`, `completed`, `canceled`); `null` when Linear sent no state. */
  readonly stateType: string | null;
  /** `updatedFrom.stateId`: the state the issue had before an update that changed it; `null` for any other change (its state did not move). */
  readonly previousStateId: string | null;
  /** The issue's `updatedAt` as Linear sent it: with the issue and the state, the key of one change, whatever delivery brings it again. */
  readonly updatedAt: string | null;
  /**
   * When the change happened, from the payload's signed `createdAt` (the same on Linear's retries): with the states it moved between, the key of a change
   * Linear sent without `updatedAt`. `null` when the payload had none (never the delivery's `webhookTimestamp`, which a retry changes), and for a change stored
   * before this was read: the key is then the states alone.
   */
  readonly changedAt: string | null;
  readonly actor: LinearChangeActor;
}

/** A comment of the workspace changed: what the comment sync (ADR-0124 §3) reads of it. */
export interface LinearCommentChange {
  readonly kind: 'COMMENT';
  readonly action: LinearChangeAction;
  readonly commentId: string;
  /** `null` for a comment that is not an issue's (a project update's, a document's). */
  readonly issueId: string | null;
  /** The comment's markdown, as Linear sent it. Stored with the delivery until it is processed, never logged. */
  readonly body: string;
  /** The Linear user who wrote it; `null` for a comment of an integration or an external user. */
  readonly userId: string | null;
  /** That user's e-mail as the webhook carried it; the author is mapped by the address Linear has now (ADR-0124 §3). Never logged, never sent anywhere. */
  readonly userEmail: string | null;
}

/** The webhooks Tasuke takes in (ADR-0124 §7). Any other kind Linear sends is ignored before it is recorded. */
export type LinearWebhookEvent = LinearAppRevoked | LinearIssueChange | LinearCommentChange;
export type LinearWebhookKind = LinearWebhookEvent['kind'];

/** One verified delivery of a webhook, as the acceptance reads it. */
export interface LinearWebhookDelivery {
  /** `Linear-Delivery`: a UUID v4 that identifies the delivery, the same on Linear's retries; always in lower case (normalised once, at the gate). */
  readonly deliveryId: string;
  /** Linear's `organizationId`: the workspace the webhook belongs to. */
  readonly workspaceId: string;
  /** Linear's `actor.id`: who made the change; `null` when Linear names none (a deleted user, an app event). */
  readonly actorId: string | null;
  readonly event: LinearWebhookEvent;
}
