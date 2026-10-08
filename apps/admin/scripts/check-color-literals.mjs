// The color guard of the panel (part of `lint`): no hex color and no color function in the style of a component or of a stylesheet, except in `app/assets/css/tokens.css`, where the
// palette is written once. Node strips the types of the TypeScript module, so the rule is the one the unit test pins (`shared/color-literals.ts`).
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { findColorLiterals } from '../shared/color-literals.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
const app = join(root, 'app');
const palette = join(app, 'assets', 'css', 'tokens.css');

function* files(directory) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== '__tests__' && entry.name !== 'node_modules') yield* files(path);
    } else if (/\.(vue|css)$/.test(entry.name) && path !== palette) yield path;
  }
}

let problems = 0;
for (const file of files(app)) {
  for (const { line, literal } of findColorLiterals(readFileSync(file, 'utf8'), file)) {
    problems += 1;
    console.error(`${relative(root, file).split(sep).join('/')}:${line}  color literal ${literal}  use a token from app/assets/css/tokens.css (var(--color-…))`);
  }
}
if (problems > 0) {
  console.error(`\n${problems} color literal${problems === 1 ? '' : 's'} outside tokens.css: a color is a token, written once (design system).`);
  process.exit(1);
}
