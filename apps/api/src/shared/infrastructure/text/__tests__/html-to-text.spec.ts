import { describe, expect, it } from 'vitest';
import { htmlToText, htmlToTextWithImages, IMAGE_PLACEHOLDER } from '../html-to-text.js';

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

// ADR-0105 §4: the same text, with the place of each image kept for the caller to fill.
describe('htmlToTextWithImages (ADR-0105 §4)', () => {
  const P = IMAGE_PLACEHOLDER;

  it('leaves a placeholder where each image stood and lists the images in that order, with their source and alternative text', () => {
    const html = '<p>Hello <img src="https://a.example/1.png" alt="first"> there</p><p><img src="https://a.example/2.png?name=x&amp;y=1"></p><p>Bye</p>';
    expect(htmlToTextWithImages(html)).toEqual({
      text: `Hello ${P} there\n\n${P}\n\nBye`,
      images: [
        { src: 'https://a.example/1.png', alt: 'first' },
        { src: 'https://a.example/2.png?name=x&y=1', alt: '' },
      ],
    });
  });

  it('still drops scripts, styles, hidden elements and pictures, with the images inside them, and keeps a link as its text and URL', () => {
    const html =
      '<style>p{color:red}</style><script>alert(1)</script><p>Hello <a href="https://desk.example/x">there</a></p>' +
      '<div style="display:none"><img src="https://tracker.example/p.gif">secret</div><picture><img src="https://a.example/p.png"></picture><p hidden>also hidden</p>';
    expect(htmlToTextWithImages(html)).toEqual({ text: 'Hello there [https://desk.example/x]', images: [] });
  });

  it('never takes a placeholder the HTML brings for an image, whether written as the character or as a reference to it', () => {
    expect(htmlToTextWithImages(`<p>a${P}b &#57344; &#xE000 c <img src="x.png"></p>`)).toEqual({ text: `ab c ${P}`, images: [{ src: 'x.png', alt: '' }] });
  });

  // No construct of html-to-text renders an image twice or drops it; what brings an extra placeholder is a reference the one-pass removal reassembles.
  it('lists no image, and leaves no placeholder in the text, when the placeholders it finds are not the images it listed', () => {
    expect(htmlToTextWithImages('<p>Hola&#5&#57344;7344; <img src="x.png" alt="logo">mundo</p>')).toEqual({ text: 'Hola mundo', images: [] });
  });

  it('does not wrap long lines', () => {
    const line = 'word '.repeat(40).trim();
    expect(htmlToTextWithImages(`<p>${line}<img src="x.png"></p>`).text).toBe(`${line}${P}`);
  });
});
