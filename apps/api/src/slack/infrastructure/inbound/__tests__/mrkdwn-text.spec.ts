import { describe, expect, it } from 'vitest';
import { plainTextOfMrkdwn } from '../mrkdwn-text.js';

/** SP-19: what an agent writes in a thread reaches Tasuke as Slack mrkdwn; a note stores the text a person reads. */
describe('the plain text of Slack mrkdwn', () => {
  it.each([
    ['links with a label', 'See <https://acme.example/docs|the docs>', 'See the docs (https://acme.example/docs)'],
    ['bare links', 'See <https://acme.example/docs>', 'See https://acme.example/docs'],
    ['links whose label is the address', '<https://acme.example|https://acme.example>', 'https://acme.example'],
    ['mail links', 'Write to <mailto:billing@acme.example|billing@acme.example>', 'Write to billing@acme.example'],
    ['mentions of people, with or without a name', 'cc <@U012AB|ada> and <@U034CD>', 'cc @ada and @U034CD'],
    ['channels', 'see <#C0SUPPORT|soporte>', 'see #soporte'],
    ['broadcasts and groups', '<!here> <!channel> <!subteam^S01|@billing>', '@here @channel @billing'],
    ['dates, by their fallback', 'due <!date^1760000000^{date}|13 Oct>', 'due 13 Oct'],
    ['dates without a fallback, by their instant', 'due <!date^1760000000^{date}>', 'due 2025-10-09T08:53:20Z'],
    // A crafted instant outside what a Date holds (±8.64e15 ms) keeps the raw command instead of throwing a RangeError.
    ['a date past the range of an instant, as written', 'due <!date^99999999999999999^{date}>', 'due date^99999999999999999^{date}'],
    ['a date before the range of an instant, as written', 'due <!date^-9000000000000^{date}>', 'due date^-9000000000000^{date}'],
    ['groups without a name, by their id', 'ask <!subteam^S01>', 'ask @S01'],
    ['the escaped characters, last', 'a &lt; b &amp;&amp; c &gt; d &amp;lt;', 'a < b && c > d &lt;'],
  ])('turns %s into text', (_, mrkdwn, text) => {
    expect(plainTextOfMrkdwn(mrkdwn)).toBe(text);
  });

  it('keeps the emphasis marks and the lines as they were written, trimmed at the ends', () => {
    expect(plainTextOfMrkdwn('  *Importante*: _revisar_\n\n```código```  ')).toBe('*Importante*: _revisar_\n\n```código```');
  });
});
