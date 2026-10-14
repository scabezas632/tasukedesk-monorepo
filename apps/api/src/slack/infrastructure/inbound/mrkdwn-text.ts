/** Slack's entities: `<target|label>` or `<target>`, never nesting. */
const ENTITY = /<([^<>|]+)(?:\|([^<>]*))?>/g;

const textOf = (target: string, label: string | undefined): string => {
  if (target.startsWith('@')) return `@${label ?? target.slice(1)}`;
  if (target.startsWith('#')) return `#${label ?? target.slice(1)}`;
  if (target.startsWith('!')) {
    const command = target.slice(1);
    if (label !== undefined) return label.startsWith('@') || command.startsWith('date^') ? label : `@${label}`;
    return unlabeledSpecial(command);
  }
  if (target.startsWith('mailto:')) return label ?? target.slice('mailto:'.length);
  return label === undefined || label === '' || label === target ? target : `${label} (${target})`;
};

/** A special entity without a label: a broadcast by its name, a group by its id, a date by its instant (UTC); never a bare `@date`. */
const unlabeledSpecial = (command: string): string => {
  const [kind = command, argument] = command.split('^');
  if (kind === 'date') {
    const instant = new Date(Number(argument) * 1000);
    // A crafted number past what a Date holds (finite, but beyond ±8.64e15 ms) makes an invalid date: its raw command, never a RangeError.
    return Number.isNaN(instant.getTime()) ? command : instant.toISOString().replace('.000Z', 'Z');
  }
  if (kind === 'subteam' && argument !== undefined && argument !== '') return `@${argument}`;
  return `@${kind}`;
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
