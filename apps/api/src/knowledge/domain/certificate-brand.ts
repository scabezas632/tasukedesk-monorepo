import { closestPassingColor, mix, parseHexColor } from '../../shared/kernel/color-contrast.js';
import type { HexColor } from '../../shared/kernel/color-contrast.js';
import type { PublicPageAppearance } from '../../shared/kernel/public-page-appearance.js';

const WHITE = parseHexColor('#ffffff').unwrap();
/** WCAG AA for text. */
const READABLE = 4.5;

/** What the sheet of a certificate takes from the brand of its product (ADR-0170 §7). */
export interface CertificateBrand {
  /** Its absolute public URL; `null` without one. */
  readonly logo: string | null;
  /** The band, as the product chose it, and what is written on it. */
  readonly header: HexColor;
  readonly headerInk: HexColor;
  /** The title, the frame and the medal. It reads on the paper, as both inks do. */
  readonly accent: HexColor;
  readonly ink: HexColor;
  readonly soft: HexColor;
}

/** The closest colour to this one that reads on the paper. */
export const onPaper = (color: HexColor): HexColor => closestPassingColor(color, WHITE, READABLE);

/** The paper is white also on a dark page, so it takes the logo and the colours of a light one. */
export function certificateBrandOf({ logo, colors }: Pick<PublicPageAppearance, 'logo' | 'colors'>): CertificateBrand {
  const { headerBackground, headerInk, ink } = colors.light;
  const text = onPaper(ink);
  return { logo: logo.light ?? logo.dark, header: headerBackground, headerInk, accent: onPaper(headerBackground), ink: text, soft: onPaper(mix(text, WHITE, 0.7)) };
}
