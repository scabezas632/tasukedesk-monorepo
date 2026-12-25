/** The files of dist/served/ (ADR-0113 §3), from the bytes of one bundle of dist/. */
export interface ServedBundle {
  /** The bundle without its trailing sourceMappingURL line. */
  readonly js: Buffer;
  readonly gzip: Buffer;
  readonly brotli: Buffer;
  /** `sha384-<base64>` of `js`, ready for `integrity`. */
  readonly sri: string;
}

export function servedBundle(source: Buffer): ServedBundle;
