// The action guard of the panel (part of `lint`, ADR-0100): `var(--color-action)` fills what can be pressed, and text or a thin line in the action colour is `var(--color-action-text)`,
// because the fill reads 3.0:1 on the dark surface. The rule, the walk and the allowed exceptions (each with its reason) are `shared/action-roles.ts` (unit-tested).
import { fileURLToPath } from 'node:url';
import { findActionAsLineIn, staleAllowancesIn } from '../shared/action-roles.ts';

const app = fileURLToPath(new URL('../app', import.meta.url));
const found = findActionAsLineIn(app);
for (const { file, line, selector, property } of found) console.error(`app/${file}:${line}  ${selector} { ${property}: var(--color-action) }  text or a line takes var(--color-action-text)`);
const stale = staleAllowancesIn(app);
for (const { file, selector, property } of stale) console.error(`shared/action-roles.ts  the allowance for app/${file} ${selector} { ${property} } matches nothing: remove it`);
if (found.length + stale.length > 0) {
  console.error(`\n${found.length} use${found.length === 1 ? '' : 's'} of the action fill as text or a line, ${stale.length} stale allowance${stale.length === 1 ? '' : 's'}.`);
  process.exit(1);
}
