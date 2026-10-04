import 'reflect-metadata';
import { writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { generateOpenApi } from './generate-openapi.js';

// Writes apps/api/openapi.json (committed; the SDK is generated from it, ADR-0013).
// The `openapi` script compiles into its own `.openapi-build/` folder before running this file, so the
// document always reflects the current sources: a stale `dist/` can never be used standalone, and the task
// does not depend on `build` (no race writing `dist/` when turbo runs both). Cost: one extra `tsc` run.
const target = fileURLToPath(new URL('../openapi.json', import.meta.url));
await writeFile(target, await generateOpenApi());
console.log(`OpenAPI document written to ${target}`);
