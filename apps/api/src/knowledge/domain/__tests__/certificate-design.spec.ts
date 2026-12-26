import { describe, expect, it } from 'vitest';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { InvalidKnowledgeSettingsError } from '../article.errors.js';
import { designOf, MAX_CERTIFICATE_TITLE, MAX_SIGNATURE_NAME, MAX_SIGNATURE_ROLE, parseCertificateSettings, resolveCertificate } from '../certificate-design.js';
import type { CertificateSettings } from '../certificate-design.js';

const settings = (over: Partial<CertificateSettings> = {}): CertificateSettings => ({ header: 'logo', frame: 'plain', medal: false, title: { es: 'Diploma', en: 'Diploma' }, signature: null, ...over });

describe('the design of the certificates of a product (ADR-0170 §7)', () => {
  it('is, until somebody customises it, the classic frame with its medal, the default titles, no signature and the header of the public pages', () => {
    expect(resolveCertificate(null, 'name')).toEqual({ header: 'name', frame: 'classic', medal: true, title: { es: 'Certificado', en: 'Certificate' }, signature: null });
  });

  it('keeps the header once it is customised, and calls a blank title by the default one', () => {
    expect(resolveCertificate(settings({ title: { es: '', en: 'Award' } }), 'band')).toMatchObject({ header: 'logo', title: { es: 'Certificado', en: 'Award' } });
    expect(designOf(settings({ signature: { name: 'Elena Prado', role: '' } }), 'band')).toEqual({ header: 'logo', frame: 'plain', medal: false, title: { es: 'Diploma', en: 'Diploma' } });
  });

  it('reads each text trimmed, in one Unicode form, and takes a signature with nothing in it as none', () => {
    const read = expectOk(parseCertificateSettings(settings({ title: { es: ' Capacitacio\u0301n ', en: '  ' }, signature: { name: ' Elena Prado ', role: ' Direcci\u00f3n ' } })));
    expect(read).toMatchObject({ title: { es: 'Capacitaci\u00f3n', en: '' }, signature: { name: 'Elena Prado', role: 'Direcci\u00f3n' } });
    expect(expectOk(parseCertificateSettings(settings({ signature: { name: ' ', role: '' } }))).signature).toBeNull();
    expect(expectOk(parseCertificateSettings(settings({ signature: { name: 'Elena', role: ' ' } }))).signature).toEqual({ name: 'Elena', role: '' });
  });

  it('takes as much as it bounds', () => {
    expectOk(parseCertificateSettings(settings({ title: { es: 'x'.repeat(MAX_CERTIFICATE_TITLE), en: '👋'.repeat(MAX_CERTIFICATE_TITLE) }, signature: { name: 'x'.repeat(MAX_SIGNATURE_NAME), role: 'x'.repeat(MAX_SIGNATURE_ROLE) } })));
  });

  it.each<[string, Partial<CertificateSettings>, string, string]>([
    ['a title too long', { title: { es: 'x'.repeat(41), en: '' } }, 'certificate.title.es', 'TOO_LONG'],
    ['a title of two lines', { title: { es: '', en: 'a\nb' } }, 'certificate.title.en', 'INVALID'],
    ['a name too long', { signature: { name: 'x'.repeat(81), role: '' } }, 'certificate.signature.name', 'TOO_LONG'],
    ['a role of two lines', { signature: { name: 'Elena', role: 'a\u2028b' } }, 'certificate.signature.role', 'INVALID'],
    ['a role without a name', { signature: { name: ' ', role: 'Dirección' } }, 'certificate.signature.name', 'REQUIRED'],
  ])('refuses %s, naming the field', (_, over, field, reason) => {
    expect(expectErr(parseCertificateSettings(settings(over)), InvalidKnowledgeSettingsError)).toMatchObject({ field, reason });
  });
});
