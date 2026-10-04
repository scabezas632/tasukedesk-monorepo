import 'reflect-metadata';
import { writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { generateOpenApi } from './generate-openapi.js';

// dist/openapi.js writes apps/api/openapi.json (committed; the SDK is generated from it, ADR-0013).
const target = fileURLToPath(new URL('../openapi.json', import.meta.url));
await writeFile(target, await generateOpenApi());
console.log(`OpenAPI document written to ${target}`);
