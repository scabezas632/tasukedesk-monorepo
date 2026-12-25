import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { brotliDecompressSync, gunzipSync } from 'node:zlib';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option } from '../../../shared/kernel/result.js';
import { WIDGET_BUNDLE_ENCODINGS, WIDGET_BUNDLE_FILES } from '../../application/ports/widget-bundle.js';
import type { WidgetBundle, WidgetBundleEncoding, WidgetBundleFile, WidgetBundleSource } from '../../application/ports/widget-bundle.js';

// A bundle directory holds WIDGET_BUNDLE_FILES and their compressed forms (packages/widget/scripts/served-bundle.mjs writes them; the API image carries them in /app/widget).
const SUFFIXES: Readonly<Record<WidgetBundleEncoding, string>> = { br: '.br', gzip: '.gz' };
const DECODERS: Readonly<Record<WidgetBundleEncoding, (bytes: Buffer) => Buffer>> = { br: brotliDecompressSync, gzip: gunzipSync };

type ReadFile = (path: string) => Buffer;

function readOrNone(read: ReadFile, path: string): Option<Buffer> {
  try {
    return Some(read(path));
  } catch {
    return None; // missing or unreadable: the installation has no such file, never a failed start (ADR-0113 §3)
  }
}

/** A precompressed form, kept only when it decodes to exactly the served file: a stale or broken one is never sent. */
function encodedOrNone(read: ReadFile, path: string, encoding: WidgetBundleEncoding, identity: Buffer): Option<Buffer> {
  const bytes = readOrNone(read, path + SUFFIXES[encoding]);
  if (bytes.isNone()) return None;
  try {
    return DECODERS[encoding](bytes.unwrap()).equals(identity) ? bytes : None;
  } catch {
    return None;
  }
}

/** Reads one bundle of `directory` (its file and the compressed forms that match it) and hashes it. `None` when the file is not there. */
export function loadWidgetBundle(directory: string, file: WidgetBundleFile, read: ReadFile = readFileSync): Option<WidgetBundle> {
  const path = join(directory, file);
  const found = readOrNone(read, path);
  if (found.isNone()) return None;
  const identity = found.unwrap();
  const encoded: Partial<Record<WidgetBundleEncoding, Uint8Array>> = {};
  for (const encoding of WIDGET_BUNDLE_ENCODINGS) {
    const bytes = encodedOrNone(read, path, encoding, identity);
    if (bytes.isSome()) encoded[encoding] = bytes.unwrap();
  }
  return Some({ identity, encoded, hash: createHash('sha256').update(identity).digest('base64url') });
}

/** ADR-0113 §3: the bundles read once, when the API starts, and served from memory; a later change of the files needs a restart (a new image does). */
export class FileWidgetBundleSource implements WidgetBundleSource {
  private readonly bundles: ReadonlyMap<WidgetBundleFile, Option<WidgetBundle>>;

  constructor(directory: string, read: ReadFile = readFileSync) {
    this.bundles = new Map(WIDGET_BUNDLE_FILES.map((file) => [file, loadWidgetBundle(directory, file, read)]));
  }

  current(file: WidgetBundleFile): Option<WidgetBundle> {
    return this.bundles.get(file) ?? None;
  }
}
