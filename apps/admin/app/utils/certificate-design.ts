import type { CertificateBrand, CertificateSettings } from '@tasuke/sdk';

/** ADR-0170 §7: what the administrator of a product chooses of its certificates, while it is not saved. The bounds are those of the API, which judges them again. */
export const MAX_CERTIFICATE_TITLE = 40;
export const MAX_SIGNATURE_NAME = 80;
export const MAX_SIGNATURE_ROLE = 80;
/** What a sheet is headed with in each language when its title is left blank. */
export const DEFAULT_CERTIFICATE_TITLES = { es: 'Certificado', en: 'Certificate' } as const;
export type CertificateLanguage = keyof typeof DEFAULT_CERTIFICATE_TITLES;

export interface CertificateDraft {
  readonly header: CertificateSettings['header'];
  readonly frame: CertificateSettings['frame'];
  readonly medal: boolean;
  readonly title: { readonly es: string; readonly en: string };
  /** Who signs: both blank is nobody. */
  readonly name: string;
  readonly role: string;
}

export type CertificateField = 'title.es' | 'title.en' | 'signature.name' | 'signature.role';
export type CertificateProblem = 'TOO_LONG' | 'ROLE_WITHOUT_NAME';

export const certificateDraftOf = ({ header, frame, medal, title, signature }: CertificateSettings): CertificateDraft => ({ header, frame, medal, title, name: signature?.name ?? '', role: signature?.role ?? '' });

/** One line as the API stores it: trimmed and in one Unicode form. */
const lineOf = (text: string): string => text.trim().normalize('NFC');

/** What `PATCH` takes, which replaces the whole design: a title left blank is the default one. */
export function certificateRequestOf({ header, frame, medal, title, name, role }: CertificateDraft): CertificateSettings {
  const [signed, as] = [lineOf(name), lineOf(role)];
  return { header, frame, medal, title: { es: lineOf(title.es), en: lineOf(title.en) }, signature: signed === '' && as === '' ? null : { name: signed, role: as } };
}

/** The design as it will be drawn once saved. */
export function certificateShown(draft: CertificateDraft): CertificateSettings {
  const { title, ...rest } = certificateRequestOf(draft);
  return { ...rest, title: { es: title.es || DEFAULT_CERTIFICATE_TITLES.es, en: title.en || DEFAULT_CERTIFICATE_TITLES.en } };
}

export const isCertificateDirty = (draft: CertificateDraft, saved: CertificateSettings): boolean => JSON.stringify(certificateShown(draft)) !== JSON.stringify(certificateShown(certificateDraftOf(saved)));

export function certificateErrors(draft: CertificateDraft): Partial<Record<CertificateField, CertificateProblem>> {
  const errors: Partial<Record<CertificateField, CertificateProblem>> = {};
  const lines: ReadonlyArray<readonly [CertificateField, string, number]> = [
    ['title.es', draft.title.es, MAX_CERTIFICATE_TITLE],
    ['title.en', draft.title.en, MAX_CERTIFICATE_TITLE],
    ['signature.name', draft.name, MAX_SIGNATURE_NAME],
    ['signature.role', draft.role, MAX_SIGNATURE_ROLE],
  ];
  for (const [field, text, max] of lines) if ([...lineOf(text)].length > max) errors[field] = 'TOO_LONG';
  if (lineOf(draft.name) === '' && lineOf(draft.role) !== '') errors['signature.name'] = 'ROLE_WITHOUT_NAME';
  return errors;
}

/** The paper is white in both themes: these colours are the certificate's, data of the product's brand, and not the panel's (`certificate-sheet.ts` in `apps/api` mixes the same ones). */
const PAPER = '#ffffff';
const ANNULLED = { '--sheet-header': '#6b7280', '--sheet-header-ink': PAPER, '--sheet-brand': '#565c67', '--sheet-thick': '#9aa0aa', '--sheet-thin': '#d3d6db' };

export function sheetInksOf({ header, headerInk, accent, ink, soft }: CertificateBrand, annulled: boolean): Record<string, string> {
  const mixed = (color: string, share: number, other: string): string => `color-mix(in srgb, ${color} ${share}%, ${other})`;
  return {
    '--sheet-paper': PAPER,
    '--sheet-header': header,
    '--sheet-header-ink': headerInk,
    '--sheet-ink': ink,
    '--sheet-soft': soft,
    '--sheet-rule': mixed(ink, 34, PAPER),
    '--sheet-brand': accent,
    '--sheet-deep': mixed(accent, 74, 'black'),
    '--sheet-thick': accent,
    '--sheet-thin': mixed(accent, 40, PAPER),
    '--sheet-problem': '#b91c1c',
    ...(annulled ? ANNULLED : {}),
  };
}
