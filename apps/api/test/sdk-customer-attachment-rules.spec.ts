import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { AttachmentLimits } from '../src/ticketing/domain/attachment.js';
import { ATTACHMENT_EXTENSIONS, attachmentExtensionOf, DEFAULT_ATTACHMENT_TYPES } from '../src/ticketing/domain/attachment-type.js';

/**
 * ADR-0111 §6: the widget refuses a file at once when it is too large or of a type off the list, with the SDK's copy of the API's defaults
 * (`CUSTOMER_ATTACHMENT_RULES`): the SDK has no runtime workspace dependency. If the two drift, the widget refuses a file the API takes, or lets through one it
 * refuses, and no test of either side alone notices.
 */
describe('the customer attachment rules the SDK copies are the API defaults', () => {
  const path = new URL('../../../packages/sdk/src/customer-attachments.ts', import.meta.url);
  const sdk = existsSync(path) ? readFileSync(path, 'utf8') : '';
  /** A number written as a product of whole numbers (`10 * 1024 * 1024`). */
  const numberOf = (name: string): number | undefined => {
    const written = new RegExp(`${name}: ([\\d *]+),`).exec(sdk)?.[1];
    return written === undefined ? undefined : written.split('*').reduce((product, factor) => product * Number(factor.trim()), 1);
  };

  it('states the inbound limits of a message', () => {
    expect(numberOf('maxFileBytes')).toBe(AttachmentLimits.DEFAULTS.maxFileBytes);
    expect(numberOf('maxFilesPerMessage')).toBe(AttachmentLimits.DEFAULTS.maxFilesPerMessage);
    expect(numberOf('maxMessageBytes')).toBe(AttachmentLimits.DEFAULTS.maxInboundMessageBytes);
  });

  it('lists the extensions of the default allowlist, in its order', () => {
    const listed = /extensions: Object\.freeze\(\[([^\]]*)\]/.exec(sdk)?.[1];
    const extensions = listed === undefined ? undefined : [...listed.matchAll(/'([^']+)'/g)].map((match) => match[1] ?? '');
    expect(extensions).toEqual(DEFAULT_ATTACHMENT_TYPES.flatMap((type) => ATTACHMENT_EXTENSIONS[type]));
  });

  // The API reads a name without an extension (none, a leading dot only, a trailing dot) as no claim at all and lets the content decide; the widget must not
  // refuse what the API would take (ADR-0111 §6: «la API decide»).
  it.each(['captura', '.bashrc', 'informe.', 'factura.PDF', 'foto.jpeg', 'archivo.tar.gz', 'programa.exe', 'a.b.c.docx'])('reads the extension of %s as the API does', async (name) => {
    const rules = (await import(/* @vite-ignore */ path.href)) as { customerAttachmentExtensionOf: (name: string) => string | undefined };
    expect(rules.customerAttachmentExtensionOf(name)).toBe(attachmentExtensionOf(name));
  });
});

