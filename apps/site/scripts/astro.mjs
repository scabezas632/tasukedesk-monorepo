// Runs the Astro CLI with its telemetry off on every platform: a `VAR=1 command` prefix only works in POSIX shells, and Windows refuses it.
import { spawnSync } from 'node:child_process';

const result = spawnSync('astro', process.argv.slice(2), { stdio: 'inherit', shell: true, env: { ...process.env, ASTRO_TELEMETRY_DISABLED: '1' } });
process.exit(result.status ?? 1);
