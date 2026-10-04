// CI backstop that does not depend on the ESLint config being merged correctly
// (monorepo skill, boundaries.md; ADR-0014, ADR-0022 step 2).
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const failures = [];

// 1. oxide.ts is imported only by the kernel file (any import form, any quote style).
const kernelFile = 'apps/api/src/shared/kernel/result.ts';
const importOxide = /(from|import)\s*\(?\s*['"]oxide\.ts/;
const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '*.ts', '*.mts', '*.js', '*.mjs', '*.vue'], { encoding: 'utf8' })
  .split('\n')
  .filter((file) => file !== '' && file !== kernelFile);
for (const file of files) {
  if (importOxide.test(readFileSync(file, 'utf8'))) failures.push(`${file} imports oxide.ts (only ${kernelFile} may)`);
}

// 2. oxide.ts is a dependency of apps/api only.
const manifests = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '**/package.json', 'package.json'], { encoding: 'utf8' })
  .split('\n')
  .filter((file) => file !== '' && file !== 'apps/api/package.json');
for (const file of manifests) {
  const pkg = JSON.parse(readFileSync(file, 'utf8'));
  const deps = { ...pkg.dependencies, ...pkg.devDependencies, ...pkg.peerDependencies };
  if ('oxide.ts' in deps) failures.push(`${file} depends on oxide.ts (apps/api only)`);
}

if (failures.length > 0) {
  console.error(failures.join('\n'));
  process.exit(1);
}
console.log('Boundary checks passed.');
