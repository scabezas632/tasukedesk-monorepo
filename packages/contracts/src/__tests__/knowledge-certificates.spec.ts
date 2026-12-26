import { describe, expect, it } from 'vitest';
import { customerCertificateSchema, offeredCertificateSchema } from '../knowledge.js';

const offered = { id: '0198f0c1-7b2e-7c3a-9d41-5a6e2f8b1e01', kind: 'ARTICLE', title: 'Entrar', academyName: 'Academia', examNumber: 1, earnedOn: '2027-01-03', annulledAt: null };
const brand = { logo: null, header: '#1e3a8a', headerInk: '#ffffff', accent: '#1e3a8a', ink: '#111827', soft: '#585d68' };
const listed = { ...offered, name: null, design: { header: 'band', frame: 'classic', medal: true, title: { es: 'Certificado', en: 'Certificate' } }, brand, signature: null, publicLink: null };
const issued = { ...listed, name: 'Ana Pérez', currentName: 'Ana Pérez', issuedAt: '2027-01-03T15:00:00.000Z', qr: null };

/** ADR-0170 §7: what the academy draws a certificate with. */
describe('the certificates of a customer', () => {
  it('are listed with the name, the look and the public link of each one', () => {
    expect(offeredCertificateSchema.parse(listed)).toEqual(listed);
    for (const one of [{ ...listed, name: 'Ana', publicLink: { shared: false, url: null } }, { ...listed, brand: { ...brand, logo: 'https://desk.example/logo' }, publicLink: { shared: true, url: 'https://academia.example/x' } }]) expect(offeredCertificateSchema.parse(one)).toEqual(one);
    expect(offeredCertificateSchema.safeParse({ ...listed, brand: { ...brand, accent: 'blue' } }).success).toBe(false); // it is written in a style
    for (const missing of ['name', 'design', 'brand', 'signature', 'publicLink']) expect(offeredCertificateSchema.safeParse({ ...listed, [missing]: undefined }).success).toBe(false);
  });

  it('carry, once opened, the code of their public address, or none while there is no address', () => {
    for (const qr of [null, { size: 33, path: 'M0 0h7v1h-7z' }]) expect(customerCertificateSchema.parse({ ...issued, qr }).qr).toEqual(qr);
    expect(customerCertificateSchema.safeParse({ ...issued, qr: undefined }).success).toBe(false);
    expect(customerCertificateSchema.safeParse({ ...issued, name: null }).success).toBe(false); // an issued one has a name
  });
});
