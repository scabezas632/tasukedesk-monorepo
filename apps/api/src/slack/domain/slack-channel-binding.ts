/** What a Slack channel is chosen for (docs/06): a product's thread per ticket, a team's thread per escalation, or the platform's triage queue (ADR-0018). */
export type SlackChannelTarget = { readonly kind: 'PRODUCT'; readonly productId: string } | { readonly kind: 'TEAM'; readonly teamId: string } | { readonly kind: 'TRIAGE' };

/** One channel per target in the organization: `PRODUCT:<id>`, `TEAM:<id>` or `TRIAGE`, with canonical ids. */
export type SlackChannelKey = `PRODUCT:${string}` | `TEAM:${string}` | 'TRIAGE';

export function slackChannelKeyOf(target: SlackChannelTarget): SlackChannelKey {
  switch (target.kind) {
    case 'PRODUCT':
      return `PRODUCT:${target.productId}`;
    case 'TEAM':
      return `TEAM:${target.teamId}`;
    case 'TRIAGE':
      return 'TRIAGE';
  }
}

/** The target a key names: the inverse of `slackChannelKeyOf`, so that the encoding lives here only. */
export function slackChannelTargetOf(key: SlackChannelKey): SlackChannelTarget {
  if (key === 'TRIAGE') return { kind: 'TRIAGE' };
  const separator = key.indexOf(':');
  const id = key.slice(separator + 1);
  return key.slice(0, separator) === 'TEAM' ? { kind: 'TEAM', teamId: id } : { kind: 'PRODUCT', productId: id };
}

/**
 * The channel chosen for a target. `external` is what Slack said when it was chosen (a Slack Connect channel, `is_ext_shared`): such a channel never receives
 * internal content (golden rule 2, ADR-0054 §8). The name is kept for the panel only; Tasuke posts by id.
 */
export interface SlackChannelBinding {
  readonly key: SlackChannelKey;
  readonly channelId: string;
  readonly channelName: string;
  readonly external: boolean;
  readonly updatedAt: Date;
}

/** A Slack conversation id of a channel: `C…` (public) or `G…` (private, older workspaces). Direct messages (`D…`) are never a target. */
export const isSlackChannelId = (value: string): boolean => /^[CG][A-Z0-9]{2,30}$/.test(value);
