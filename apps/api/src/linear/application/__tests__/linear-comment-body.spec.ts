import { describe, expect, it } from 'vitest';
import { checkMarkdownBody, MAX_MARKDOWN_BODY, plainTextOf } from '../../../shared/kernel/message-body.js';
import { LINEAR_COMMENT_TEXT_MAX, messageBodyOfLinearComment } from '../linear-comment-body.js';

const valid = (markdown: string): string => {
  const checked = checkMarkdownBody(markdown, []);
  expect(checked.isOk()).toBe(true);
  return plainTextOf(markdown, 'MARKDOWN');
};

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
