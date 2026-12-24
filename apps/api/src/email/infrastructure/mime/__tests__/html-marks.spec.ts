import { describe, expect, it } from 'vitest';
import { anchorsOf, signatureHeadOf } from '../html-marks.js';

describe('anchorsOf (ADR-0108 §4)', () => {
  it('lists the http and https links of the HTML in document order, with their visible text, whitespace collapsed', () => {
    const html = '<p>Usa el <a href="https://x.example/a?b=1&amp;c=2">enlace de\n   <b>recuperación</b></a> o <a href="HTTP://y.example/">la ayuda</a>.</p>';
    expect(anchorsOf(html)).toEqual([
      { text: 'enlace de recuperación', href: 'https://x.example/a?b=1&c=2' },
      { text: 'la ayuda', href: 'HTTP://y.example/' },
    ]);
  });

  it('ignores every other address: mailto, tel, javascript, relative and fragment links, and anchors without href', () => {
    const html = '<a href="mailto:jane@acme.example">Jane</a><a href="tel:+56912345678">Llamar</a><a href="javascript:alert(1)">Clic</a>' +
      '<a href="/docs">Docs</a><a href="#top">Arriba</a><a name="x">Ancla</a>';
    expect(anchorsOf(html)).toEqual([]);
  });

  it('leaves images, scripts and styles out of the text, and drops a link with no text left', () => {
    const html = '<a href="https://x.example/a"><img src="cid:logo" alt="Logo">Ver<script>bad()</script></a><a href="https://x.example/b"><img src="https://t.example/p.gif"></a>';
    expect(anchorsOf(html)).toEqual([{ text: 'Ver', href: 'https://x.example/a' }]);
  });

  it('normalizes the text to NFC, like the body', () => {
    const decomposed = 'recuperacio\u0301n';
    expect(anchorsOf(`<a href="https://x.example/a">${decomposed}</a>`)).toEqual([{ text: 'recuperación', href: 'https://x.example/a' }]);
  });
});

describe('signatureHeadOf (ADR-0073 §2)', () => {
  it('is the first line of the block without its address, whatever run of blanks the line has', () => {
    const run = '&nbsp;'.repeat(100_000);
    const started = performance.now();
    expect(signatureHeadOf(`<div class="gmail_signature">Jane${run}<a href="https://acme.example">Doe</a><br>Acme</div>`)).toBe(`Jane${'\u00a0'.repeat(56)}`);
    expect(signatureHeadOf(`<div class="gmail_signature"><a href="https://acme.example">Jane Doe</a>${run}</div>`)).toBe('Jane Doe');
    expect(performance.now() - started).toBeLessThan(1500);
  });
});
