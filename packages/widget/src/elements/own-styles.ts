import { noChange } from 'lit';
import { directive, Directive, PartType } from 'lit/directive.js';
import type { DirectiveResult, ElementPart, PartInfo } from 'lit/directive.js';

type Styles = Readonly<Record<string, string | number>>;

class OwnStyles extends Directive {
  private style: CSSStyleDeclaration | undefined;
  private given: readonly string[] = [];

  constructor(part: PartInfo) {
    super(part);
    if (part.type !== PartType.ELEMENT) throw new Error('ownStyles goes in the tag of an element: <div ${ownStyles({ … })}>');
  }

  override update({ element }: ElementPart, [styles]: [Styles]): typeof noChange {
    this.style = (element as HTMLElement).style;
    return this.render(styles);
  }

  override render(styles: Styles): typeof noChange {
    for (const name of this.given) if (!(name in styles)) this.style?.removeProperty(name);
    for (const [name, value] of Object.entries(styles)) this.style?.setProperty(name, String(value));
    this.given = Object.keys(styles);
    return noChange;
  }
}

/**
 * The styles an element is given as it is drawn (its place in a grid, how much of a file went up, a colour of the brand), written through the CSSOM: `<div ${ownStyles({ '--row': 3 })}>`.
 * The page of a product may forbid inline styles (a `style-src` without 'unsafe-inline'), and then a `style` attribute is ignored: a string in the template is one, and so is the first
 * render of lit's `styleMap`.
 */
export const ownStyles: (styles: Styles) => DirectiveResult = directive(OwnStyles);
