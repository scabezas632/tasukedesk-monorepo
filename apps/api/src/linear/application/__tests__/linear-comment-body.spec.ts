import { describe, expect, it } from 'vitest';
import { checkMarkdownBody, MAX_MARKDOWN_BODY, plainTextOf } from '../../../shared/kernel/message-body.js';
import { LINEAR_COMMENT_TEXT_MAX, messageBodyOfLinearComment } from '../linear-comment-body.js';

const valid = (markdown: string): string => {
  const checked = checkMarkdownBody(markdown, []);
  expect(checked.isOk()).toBe(true);
  return plainTextOf(markdown, 'MARKDOWN');
};

/** What a browser reads as a host in the body: full-width and ideographic forms folded, percent escapes decoded, invisible characters and escapes removed. */
const revealed = (markdown: string): string =>
  markdown
    .normalize('NFKC')
    .replace(/[\u3002\uFF0E\uFF61]/g, '.')
    .replace(/%2e/gi, '.')
    .replace(/[\u00AD\u200B-\u200D\u2060\uFEFF\\]/g, '')
    .toLowerCase();

/** ADR-0124 §3 and ADR-0087: a comment written in Linear's markdown becomes a message body of the panel's closed subset, read literally. */
describe('messageBodyOfLinearComment', () => {
  it('keeps the text literal: a mark of Linear\'s markdown is text, never formatting of the panel', () => {
    const markdown = messageBodyOfLinearComment('**Fixed** in `v2.3` # see\n\n1. restart the VPN');

    expect(valid(markdown)).toBe('**Fixed** in `v2.3` # see\n\n1. restart the VPN');
  });

  it('keeps an https link as a link of the subset, with its text and its address', () => {
    const markdown = messageBodyOfLinearComment('See [the runbook](https://wiki.example.com/vpn?a=1) and https://status.example.com');

    expect(checkMarkdownBody(markdown, []).unwrap().document.blocks[0]).toMatchObject({ children: expect.arrayContaining([expect.objectContaining({ type: 'link', href: 'https://wiki.example.com/vpn?a=1' })]) });
    expect(valid(markdown)).toBe('See the runbook <https://wiki.example.com/vpn?a=1> and https://status.example.com');
  });

  it('keeps a link that may not be one of the subset (http, javascript) as its text only', () => {
    expect(valid(messageBodyOfLinearComment('[old site](http://old.example.com) [x](javascript:void) [y](ftp://files.example.com)'))).toBe('old site x y');
  });

  it('never imports an image or a file uploaded to Linear (golden rule 7): each is a short note with its name', () => {
    const markdown = messageBodyOfLinearComment('Screenshot: ![vpn-error.png](https://uploads.linear.app/a/b/c) and log [vpn.log](https://uploads.linear.app/d/e/f)');

    expect(markdown).not.toContain('uploads.linear.app');
    expect(valid(markdown)).toBe('Screenshot: [imagen de Linear no importada: vpn-error.png] and log [archivo de Linear no importado: vpn.log]');
  });

  it.each([
    ['an angle-bracket destination', 'log [vpn.log](<https://uploads.linear.app/a/b/c>)'],
    ['a single-quoted title', "log [vpn.log](https://uploads.linear.app/a/b/c 'the log')"],
    ['a parenthesized title', 'log [vpn.log](https://uploads.linear.app/a/b/c (the log))'],
    ['an address with parentheses', 'log [vpn.log](https://uploads.linear.app/a/b(1)/c)'],
    ['a reference-style link', 'log [vpn.log][1]\n\n[1]: https://uploads.linear.app/a/b/c'],
    ['a reference-style image', 'see ![shot][img]\n\n[img]: https://uploads.linear.app/a/b/c "shot"'],
    ['a bare address', 'log at https://uploads.linear.app/a/b/c?signature=xyz'],
    ['an address without scheme', 'log at uploads.linear.app/a/b/c'],
    ['an autolink', 'log at <https://uploads.linear.app/a/b/c>'],
    ['HTML', 'log <img src="https://uploads.linear.app/a/b/c"> <a href=\'https://UPLOADS.linear.app/d\'>x</a>'],
    ['another Linear file host', 'log https://public.linear.app/a/b/c.png'],
    ['a link text that is an upload', '[https://uploads.linear.app/a/b/c](https://wiki.example.com)'],
    ['a fully-qualified host with a trailing dot', 'log [vpn.log](https://uploads.linear.app./a/b/c) and https://uploads.linear.app./d/e'],
    ['a scheme-less host with a trailing dot', 'log at uploads.linear.app./a/b/c'],
    ['a host in capitals with a trailing dot', 'log <a href="HTTPS://UPLOADS.LINEAR.APP./a">x</a>'],
    ['a host in full-width letters (IDN)', 'log [vpn.log](https://uploads.ｌｉｎｅａｒ.ａｐｐ/a/b/c) and https://uploads．ｌｉｎｅａｒ．app/d'],
    ['a host with ideographic full stops', 'log https://uploads。linear。app/a/b/c'],
    ['a host with percent-encoded dots', 'log [vpn.log](https://uploads%2Elinear%2eapp/a/b/c) and https://uploads%2elinear.app/d'],
    ['a host with an invisible character inside', 'log https://uploads.lin\u200Bear.app/a/b/c'],
  ])('never lets a file hosted by Linear through, in %s (golden rule 7: no signed upload address reaches a ticket, nor a customer)', (_, comment) => {
    const markdown = messageBodyOfLinearComment(comment);

    expect(revealed(markdown)).not.toMatch(/[a-z0-9-]+\.linear\.app/);
    expect(valid(markdown)).toContain('[archivo de Linear no importado');
  });

  it.each([
    ['dotted runs without a Linear host', 'a.'.repeat(50_000)],
    ['dotted runs ending in a Linear host', `${'a.'.repeat(50_000)}linear.app`],
    ['a scheme-like run', 'a-'.repeat(50_000)],
    ['opening brackets', '['.repeat(100_000)],
    ['links that never close', '[a](b'.repeat(20_000)],
    ['images whose text never ends', '![x'.repeat(33_000)],
  ])('reads a 100,000-character comment of %s in linear time (no backtracking blocks the event loop)', (_, comment) => {
    const started = performance.now();
    messageBodyOfLinearComment(comment);

    expect(performance.now() - started).toBeLessThan(1_000);
  });

  it('keeps a link to a Linear page (an issue, a project): it is no file', () => {
    expect(valid(messageBodyOfLinearComment('Dup of [OPS-7](https://linear.app/acme/issue/OPS-7)'))).toBe('Dup of OPS-7 <https://linear.app/acme/issue/OPS-7>');
  });

  it('drops an image hosted anywhere else too, keeping its name: a message carries no remote image', () => {
    const markdown = messageBodyOfLinearComment('![chart](https://cdn.example.com/chart.png)');

    expect(markdown).not.toContain('cdn.example.com');
    expect(valid(markdown)).toBe('[imagen de Linear no importada: chart]');
  });

  it('answers a comment with nothing to keep with a note instead of an empty body', () => {
    expect(valid(messageBodyOfLinearComment('   \n  '))).toBe('[comentario de Linear sin texto]');
  });

  it('cuts a long comment between characters, never inside a surrogate pair, with a mark, and stays within the size of a markdown body', () => {
    const long = `${'😀'.repeat(LINEAR_COMMENT_TEXT_MAX)}*`;
    const markdown = messageBodyOfLinearComment(long);

    expect(markdown.length).toBeLessThanOrEqual(MAX_MARKDOWN_BODY);
    const text = valid(markdown);
    expect(text.endsWith('… [comentario recortado]')).toBe(true);
    expect([...text.replace('… [comentario recortado]', '')].every((char) => char === '😀')).toBe(true);
  });

  it('stays within the size of a markdown body even when every character must be escaped', () => {
    const markdown = messageBodyOfLinearComment('*'.repeat(LINEAR_COMMENT_TEXT_MAX * 3));

    expect(markdown.length).toBeLessThanOrEqual(MAX_MARKDOWN_BODY);
    valid(markdown);
  });
});
