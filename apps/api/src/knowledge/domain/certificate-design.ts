import { PublicPageHeader } from '../../shared/kernel/public-page-options.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { InvalidKnowledgeSettingsError } from './article.errors.js';
import type { KnowledgeSettingsField } from './article.errors.js';
import { parseLine } from './text-line.js';

/** ADR-0170 §7: the frame of the sheet: the classic double line, a single plain one, or none. */
export const CertificateFrame = { CLASSIC: 'classic', PLAIN: 'plain', NONE: 'none' } as const;
export type CertificateFrame = (typeof CertificateFrame)[keyof typeof CertificateFrame];

export const MAX_CERTIFICATE_TITLE = 40;
export const MAX_SIGNATURE_NAME = 80;
export const MAX_SIGNATURE_ROLE = 80;

/** What a sheet is headed with until its product names it otherwise. */
const DEFAULT_TITLES = { es: 'Certificado', en: 'Certificate' } as const;

/** Who signs a certificate: `role` is `''` when they named none. A certificate keeps the one it was issued with. */
export interface CertificateSignature {
  readonly name: string;
  readonly role: string;
}

/** How every certificate of a product looks, also those already issued. */
export interface CertificateDesign {
  readonly header: PublicPageHeader;
  readonly frame: CertificateFrame;
  readonly medal: boolean;
  readonly title: { readonly es: string; readonly en: string };
}

/** What the administrator of a product decides of its certificates. Kept, a title of `''` is the default one. */
export interface CertificateSettings extends CertificateDesign {
  readonly signature: CertificateSignature | null;
}

function textOf(raw: string, max: number, field: KnowledgeSettingsField): Result<string, InvalidKnowledgeSettingsError> {
  const line = parseLine(raw, max);
  return line.isErr() ? Err(new InvalidKnowledgeSettingsError(field, line.unwrapErr())) : Ok(line.unwrap());
}

/** A signature with nothing written is none, and a role cannot sign by itself. */
function signatureOf(raw: CertificateSignature | null): Result<CertificateSignature | null, InvalidKnowledgeSettingsError> {
  if (raw === null) return Ok(null);
  const name = textOf(raw.name, MAX_SIGNATURE_NAME, 'certificate.signature.name');
  if (name.isErr()) return Err(name.unwrapErr());
  const role = textOf(raw.role, MAX_SIGNATURE_ROLE, 'certificate.signature.role');
  if (role.isErr()) return Err(role.unwrapErr());
  if (name.unwrap() !== '') return Ok({ name: name.unwrap(), role: role.unwrap() });
  return role.unwrap() === '' ? Ok(null) : Err(new InvalidKnowledgeSettingsError('certificate.signature.name', 'REQUIRED'));
}

export function parseCertificateSettings({ header, frame, medal, title, signature }: CertificateSettings): Result<CertificateSettings, InvalidKnowledgeSettingsError> {
  const es = textOf(title.es, MAX_CERTIFICATE_TITLE, 'certificate.title.es');
  if (es.isErr()) return Err(es.unwrapErr());
  const en = textOf(title.en, MAX_CERTIFICATE_TITLE, 'certificate.title.en');
  if (en.isErr()) return Err(en.unwrapErr());
  const signed = signatureOf(signature);
  return signed.isErr() ? Err(signed.unwrapErr()) : Ok({ header, frame, medal, title: { es: es.unwrap(), en: en.unwrap() }, signature: signed.unwrap() });
}

/** What is in force. While nobody customised it (`null`), the header is the one the product chose for its public pages (ADR-0163). */
export function resolveCertificate(kept: CertificateSettings | null, publicHeader: PublicPageHeader): CertificateSettings {
  const { header, frame, medal, title, signature } = kept ?? { header: publicHeader, frame: CertificateFrame.CLASSIC, medal: true, title: { es: '', en: '' }, signature: null };
  return { header, frame, medal, title: { es: title.es || DEFAULT_TITLES.es, en: title.en || DEFAULT_TITLES.en }, signature };
}

/** The same without who signs, which each certificate says for itself. */
export function designOf(kept: CertificateSettings | null, publicHeader: PublicPageHeader): CertificateDesign {
  const { header, frame, medal, title } = resolveCertificate(kept, publicHeader);
  return { header, frame, medal, title };
}
