import { describe, expect, it } from 'vitest';
import { htmlToText } from '../html-to-text.js';

describe('htmlToText (ADR-0048 §6)', () => {
  it('drops scripts, styles, images and hidden elements, and keeps a link as its text and URL', () => {
    const html =
      '<style>p{color:red}</style><script>alert(1)</script><p>Hello <a href="https://desk.example/x">there</a></p>' +
      '<img src="https://tracker.example/p.gif" alt="pixel"><div style="display:none">secret</div><p hidden>also hidden</p>';
    const text = htmlToText(html);
    expect(text).toBe('Hello there [https://desk.example/x]');
  });

  it('does not wrap long lines', () => {
    const line = 'word '.repeat(40).trim();
    expect(htmlToText(`<p>${line}</p>`)).toBe(line);
  });
});
