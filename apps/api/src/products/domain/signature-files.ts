/**
 * ADR-0087 §5 and assumption A6: the signature's own files, the images it shows inline (a logo). At most three, each at most 1 MiB: an e-mail footer, not an
 * album. Only raster types a browser draws (the inline types of ADR-0049 §4), which the file store checks from the content.
 */
export const MAX_SIGNATURE_FILES = 3;
export const MAX_SIGNATURE_FILE_BYTES = 1024 * 1024;

/** What the product keeps of each file of its signature, to check the caps and the references of the template: its id and its size. */
export interface SignatureFileRef {
  readonly id: string;
  readonly size: number;
}
