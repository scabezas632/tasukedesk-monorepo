import { describe, expect, it } from 'vitest';
import type { CertificateBrand, CertificateSettings } from '@tasuke/sdk';
import { certificateDraftOf, certificateErrors, certificateRequestOf, certificateShown, isCertificateDirty, sheetInksOf } from '../certificate-design';

const SAVED: CertificateSettings = { header: 'band', frame: 'classic', medal: true, title: { es: 'Certificado', en: 'Certificate' }, signature: null };
const SIGNED: CertificateSettings = { ...SAVED, signature: { name: 'Elena Prado', role: 'Dirección' } };
const BRAND: CertificateBrand = { logo: null, header: '#1e3a8a', headerInk: '#ffffff', accent: '#0f766e', ink: '#111827', soft: '#585d68' };

describe('the draft of the design of a certificate (ADR-0170 §7)', () => {
  it('starts as what is saved, with nothing to save', () => {
    const draft = certificateDraftOf(SIGNED);
    expect(draft).toEqual({ header: 'band', frame: 'classic', medal: true, title: { es: 'Certificado', en: 'Certificate' }, name: 'Elena Prado', role: 'Dirección' });
    expect(isCertificateDirty(draft, SIGNED)).toBe(false);
  });

  it('has something to save once any choice differs', () => {
    const draft = certificateDraftOf(SAVED);
    for (const changed of [{ header: 'logo' as const }, { frame: 'none' as const }, { medal: false }, { title: { es: 'Diploma', en: 'Certificate' } }, { name: 'Ana' }]) expect(isCertificateDirty({ ...draft, ...changed }, SAVED)).toBe(true);
  });

  it('takes a blank title as the default one of its language, and sends it blank', () => {
    const draft = { ...certificateDraftOf(SAVED), title: { es: '  ', en: '' } };
    expect(isCertificateDirty(draft, SAVED)).toBe(false);
    expect(certificateRequestOf(draft).title).toEqual({ es: '', en: '' });
    expect(certificateShown(draft).title).toEqual({ es: 'Certificado', en: 'Certificate' });
  });

  it('sends the lines trimmed, and no signature when it has neither name nor role', () => {
    expect(certificateRequestOf({ ...certificateDraftOf(SAVED), title: { es: ' Diploma ', en: 'Diploma' }, name: '  ', role: ' ' })).toEqual({ ...SAVED, title: { es: 'Diploma', en: 'Diploma' } });
    expect(certificateRequestOf({ ...certificateDraftOf(SAVED), name: ' Ana ' }).signature).toEqual({ name: 'Ana', role: '' });
  });

  it('refuses a role without a name, at the name', () => {
    expect(certificateErrors({ ...certificateDraftOf(SAVED), role: 'Dirección' })).toEqual({ 'signature.name': 'ROLE_WITHOUT_NAME' });
  });

  it('counts characters, not code units, and refuses what passes the bounds', () => {
    const draft = certificateDraftOf(SAVED);
    expect(certificateErrors({ ...draft, title: { es: '😀'.repeat(40), en: 'x'.repeat(41) }, name: 'x'.repeat(81), role: 'x'.repeat(81) })).toEqual({ 'title.en': 'TOO_LONG', 'signature.name': 'TOO_LONG', 'signature.role': 'TOO_LONG' });
    expect(certificateErrors({ ...draft, title: { es: 'x'.repeat(40), en: '' }, name: 'x'.repeat(80), role: 'x'.repeat(80) })).toEqual({});
  });

  it('inks the sheet with the colours of the brand on white paper, and in grey once annulled', () => {
    const inks = sheetInksOf(BRAND, false);
    expect([inks['--sheet-header'], inks['--sheet-header-ink'], inks['--sheet-brand'], inks['--sheet-ink'], inks['--sheet-soft'], inks['--sheet-paper']]).toEqual(['#1e3a8a', '#ffffff', '#0f766e', '#111827', '#585d68', '#ffffff']);
    const grey = sheetInksOf(BRAND, true);
    expect([grey['--sheet-header'], grey['--sheet-brand'], grey['--sheet-thick'], grey['--sheet-thin'], grey['--sheet-ink']]).toEqual(['#6b7280', '#565c67', '#9aa0aa', '#d3d6db', '#111827']);
  });
});
