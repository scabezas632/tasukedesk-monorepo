/** Slack's entities: `<target|label>` or `<target>`, never nesting. */
const ENTITY = /<([^<>|]+)(?:\|([^<>]*))?>/g;

const textOf = (target: string, label: string | undefined): string => {
  if (target.startsWith('@')) return `@${label ?? target.slice(1)}`;
  if (target.startsWith('#')) return `#${label ?? target.slice(1)}`;
  if (target.startsWith('!')) {
    const command = target.slice(1);
    if (label !== undefined) return label.startsWith('@') || command.startsWith('date^') ? label : `@${label}`;
    return `@${command.split('^')[0] ?? command}`;
  }
  if (target.startsWith('mailto:')) return label ?? target.slice('mailto:'.length);
  return label === undefined || label === '' || label === target ? target : `${label} (${target})`;
};

/**
 * SP-19: the text of a Slack message (mrkdwn, with its entities: links, mentions, channels, `&lt;`) as the plain text a note stores and the panel shows.
 * Links keep their address next to their label; mentions keep the name Slack gave, or the id. The emphasis marks (`*`, `_`, backticks) stay as written:
 * they read the same as text. Escapes are undone last, so an escaped `&lt;` written by the agent comes back as written.
 */
export function plainTextOfMrkdwn(mrkdwn: string): string {
  return mrkdwn
    .replace(ENTITY, (_, target: string, label: string | undefined) => textOf(target, label))
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&amp;', '&')
    .trim();
}
