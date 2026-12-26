import { html, render } from 'lit';
import { describe, expect, it } from 'vitest';
import { ownStyles } from '../own-styles.js';

const drawing = () => {
  const root = document.createElement('div');
  return (styles: Readonly<Record<string, string | number>>): HTMLElement => {
    render(html`<p class="row" ${ownStyles(styles)}></p>`, root);
    return root.querySelector<HTMLElement>('p')!;
  };
};
const read = ({ style }: HTMLElement, ...names: string[]) => names.map((name) => style.getPropertyValue(name));

// That a page which forbids inline styles lets them through is proved in a browser (test/strict-page.spec.ts): happy-dom writes the attribute by itself.
describe('ownStyles', () => {
  it('writes each property, from the first render on', () => {
    const draw = drawing();
    expect(read(draw({ '--row': 3, width: '40%' }), '--row', 'width')).toEqual(['3', '40%']);
    expect(read(draw({ '--row': 4, width: '80%' }), '--row', 'width')).toEqual(['4', '80%']);
  });

  it('takes away what it no longer gives, and leaves what somebody else wrote', () => {
    const draw = drawing();
    const row = draw({ '--row': 3, '--from': 1 });
    row.style.setProperty('color', 'red');
    expect(read(draw({ '--from': 2 }), '--row', '--from', 'color')).toEqual(['', '2', 'red']);
    expect(read(draw({}), '--from', 'color')).toEqual(['', 'red']);
  });

  it('goes in the tag of an element, not in an attribute', () => {
    expect(() => {
      render(html`<p style=${ownStyles({ '--row': 1 })}></p>`, document.createElement('div'));
    }).toThrow('ownStyles');
  });
});
