// The color guard of the panel (part of `lint`): no hex color and no color function in the style of a component or of a stylesheet, except in `app/assets/css/tokens.css`, where the
// palette is written once. The rule and the walk are `shared/color-literals.ts` (unit-tested); Node strips the types of the module (engines: node ^24.11, .nvmrc 24).
import { fileURLToPath } from 'node:url';
import { findColorLiteralsIn } from '../shared/color-literals.ts';

const found = findColorLiteralsIn(fileURLToPath(new URL('../app', import.meta.url)));
for (const { file, line, literal } of found) console.error(`app/${file}:${line}  color literal ${literal}  use a token from app/assets/css/tokens.css (var(--color-…))`);
if (found.length > 0) {
  console.error(`\n${found.length} color literal${found.length === 1 ? '' : 's'} outside tokens.css: a color is a token, written once (design system).`);
  process.exit(1);
}
