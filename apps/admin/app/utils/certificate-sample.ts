import type { CertificateLanguage } from './certificate-design';

/**
 * What the sheet of a certificate says by itself (ADR-0170 §7), for its preview: the words of the API (`certificate-page.copy.ts` in `apps/api`) with somebody who passed the exam of a sample path. They
 * are the reader's, in the language of the reader and not in the panel's, so they live here in both and not in the locales.
 */
export const CERTIFICATE_SAMPLE = {
  es: {
    certifies: 'Se certifica que',
    passed: 'aprobó',
    achieved: 'Primeros pasos',
    version: 'Versión 1 del examen',
    date: 'Fecha',
    issuer: 'Emisor',
    stamp: 'Anulado',
    check: 'Comprueba que es auténtico',
    at: 'en',
    /** For a product whose academy has no name yet: it issues no certificate, and the drawing still says who would. */
    academy: 'Academia',
    person: 'Beto Díaz',
  },
  en: {
    certifies: 'This certifies that',
    passed: 'passed',
    achieved: 'First steps',
    version: 'Version 1 of the exam',
    date: 'Date',
    issuer: 'Issued by',
    stamp: 'Annulled',
    check: 'Check that it is authentic',
    at: 'at',
    academy: 'Academy',
    person: 'Beto Díaz',
  },
} as const;

/** The day as the page of a certificate writes it, here today's in the time zone of the browser. */
export const certificateDay = (at: Date, language: CertificateLanguage): string => new Intl.DateTimeFormat(language === 'es' ? 'es' : 'en-US', { day: 'numeric', month: 'long', year: 'numeric' }).format(at);

/** A code as dense as that of a real address. It says in words that it is a preview: nobody is taken anywhere by reading it (made once with `qrCodeOf` of the API). */
export const CERTIFICATE_SAMPLE_QR = {
  size: 41,
  path: 'M0 0h7v1h-7zM8 0h1v1h-1zM12 0h2v1h-2zM16 0h3v1h-3zM23 0h2v1h-2zM27 0h2v1h-2zM30 0h1v1h-1zM32 0h1v1h-1zM34 0h7v1h-7zM0 1h1v1h-1zM6 1h1v1h-1zM9 1h1v1h-1zM11 1h2v1h-2zM15 1h1v1h-1zM17 1h1v1h-1zM19 1h1v1h-1zM28 1h1v1h-1zM30 1h2v1h-2zM34 1h1v1h-1zM40 1h1v1h-1zM0 2h1v1h-1zM2 2h3v1h-3zM6 2h1v1h-1zM9 2h1v1h-1zM11 2h2v1h-2zM15 2h2v1h-2zM21 2h1v1h-1zM23 2h1v1h-1zM28 2h2v1h-2zM32 2h1v1h-1zM34 2h1v1h-1zM36 2h3v1h-3zM40 2h1v1h-1zM0 3h1v1h-1zM2 3h3v1h-3zM6 3h1v1h-1zM8 3h1v1h-1zM10 3h2v1h-2zM13 3h1v1h-1zM15 3h4v1h-4zM21 3h2v1h-2zM25 3h4v1h-4zM30 3h1v1h-1zM32 3h1v1h-1zM34 3h1v1h-1zM36 3h3v1h-3zM40 3h1v1h-1zM0 4h1v1h-1zM2 4h3v1h-3zM6 4h1v1h-1zM8 4h1v1h-1zM13 4h2v1h-2zM16 4h3v1h-3zM22 4h2v1h-2zM25 4h4v1h-4zM34 4h1v1h-1zM36 4h3v1h-3zM40 4h1v1h-1zM0 5h1v1h-1zM6 5h1v1h-1zM8 5h1v1h-1zM10 5h3v1h-3zM15 5h2v1h-2zM18 5h3v1h-3zM22 5h1v1h-1zM24 5h2v1h-2zM31 5h1v1h-1zM34 5h1v1h-1zM40 5h1v1h-1zM0 6h7v1h-7zM8 6h1v1h-1zM10 6h1v1h-1zM12 6h1v1h-1zM14 6h1v1h-1zM16 6h1v1h-1zM18 6h1v1h-1zM20 6h1v1h-1zM22 6h1v1h-1zM24 6h1v1h-1zM26 6h1v1h-1zM28 6h1v1h-1zM30 6h1v1h-1zM32 6h1v1h-1zM34 6h7v1h-7zM8 7h1v1h-1zM10 7h3v1h-3zM16 7h3v1h-3zM21 7h1v1h-1zM23 7h1v1h-1zM27 7h1v1h-1zM29 7h3v1h-3zM0 8h1v1h-1zM4 8h1v1h-1zM6 8h3v1h-3zM10 8h1v1h-1zM12 8h2v1h-2zM16 8h2v1h-2zM19 8h4v1h-4zM24 8h1v1h-1zM29 8h1v1h-1zM31 8h7v1h-7zM40 8h1v1h-1zM0 9h4v1h-4zM5 9h1v1h-1zM7 9h2v1h-2zM10 9h1v1h-1zM12 9h4v1h-4zM18 9h1v1h-1zM22 9h2v1h-2zM25 9h4v1h-4zM33 9h4v1h-4zM38 9h1v1h-1zM40 9h1v1h-1zM1 10h1v1h-1zM3 10h1v1h-1zM6 10h1v1h-1zM8 10h2v1h-2zM11 10h4v1h-4zM21 10h1v1h-1zM23 10h2v1h-2zM26 10h5v1h-5zM34 10h1v1h-1zM38 10h1v1h-1zM40 10h1v1h-1zM2 11h2v1h-2zM7 11h1v1h-1zM10 11h1v1h-1zM14 11h1v1h-1zM17 11h5v1h-5zM26 11h6v1h-6zM37 11h1v1h-1zM39 11h2v1h-2zM2 12h6v1h-6zM13 12h3v1h-3zM17 12h1v1h-1zM19 12h1v1h-1zM21 12h2v1h-2zM24 12h1v1h-1zM29 12h1v1h-1zM31 12h3v1h-3zM37 12h1v1h-1zM2 13h2v1h-2zM5 13h1v1h-1zM7 13h1v1h-1zM10 13h2v1h-2zM18 13h3v1h-3zM22 13h1v1h-1zM25 13h1v1h-1zM27 13h2v1h-2zM30 13h1v1h-1zM32 13h3v1h-3zM36 13h1v1h-1zM40 13h1v1h-1zM1 14h2v1h-2zM4 14h3v1h-3zM8 14h1v1h-1zM13 14h4v1h-4zM20 14h3v1h-3zM26 14h2v1h-2zM29 14h1v1h-1zM32 14h7v1h-7zM40 14h1v1h-1zM3 15h2v1h-2zM7 15h1v1h-1zM9 15h1v1h-1zM11 15h1v1h-1zM14 15h1v1h-1zM17 15h1v1h-1zM21 15h2v1h-2zM24 15h1v1h-1zM27 15h3v1h-3zM34 15h1v1h-1zM36 15h1v1h-1zM40 15h1v1h-1zM0 16h3v1h-3zM4 16h4v1h-4zM11 16h4v1h-4zM17 16h1v1h-1zM19 16h5v1h-5zM27 16h3v1h-3zM31 16h2v1h-2zM37 16h1v1h-1zM40 16h1v1h-1zM0 17h1v1h-1zM3 17h3v1h-3zM9 17h1v1h-1zM11 17h2v1h-2zM21 17h1v1h-1zM23 17h1v1h-1zM25 17h1v1h-1zM27 17h2v1h-2zM30 17h1v1h-1zM34 17h3v1h-3zM38 17h1v1h-1zM40 17h1v1h-1zM0 18h3v1h-3zM4 18h1v1h-1zM6 18h5v1h-5zM12 18h1v1h-1zM15 18h3v1h-3zM23 18h1v1h-1zM27 18h1v1h-1zM29 18h1v1h-1zM33 18h3v1h-3zM37 18h2v1h-2zM40 18h1v1h-1zM2 19h3v1h-3zM9 19h3v1h-3zM13 19h2v1h-2zM17 19h2v1h-2zM22 19h2v1h-2zM26 19h2v1h-2zM29 19h1v1h-1zM32 19h3v1h-3zM37 19h1v1h-1zM39 19h2v1h-2zM1 20h2v1h-2zM4 20h4v1h-4zM11 20h1v1h-1zM15 20h1v1h-1zM18 20h3v1h-3zM22 20h1v1h-1zM24 20h3v1h-3zM29 20h1v1h-1zM31 20h1v1h-1zM33 20h1v1h-1zM37 20h1v1h-1zM39 20h1v1h-1zM3 21h2v1h-2zM7 21h3v1h-3zM11 21h1v1h-1zM13 21h1v1h-1zM15 21h2v1h-2zM20 21h1v1h-1zM23 21h4v1h-4zM28 21h1v1h-1zM30 21h1v1h-1zM33 21h1v1h-1zM35 21h2v1h-2zM39 21h1v1h-1zM0 22h3v1h-3zM4 22h1v1h-1zM6 22h1v1h-1zM9 22h4v1h-4zM16 22h1v1h-1zM20 22h1v1h-1zM22 22h2v1h-2zM26 22h3v1h-3zM30 22h1v1h-1zM32 22h5v1h-5zM38 22h1v1h-1zM40 22h1v1h-1zM0 23h1v1h-1zM3 23h2v1h-2zM7 23h6v1h-6zM15 23h4v1h-4zM20 23h3v1h-3zM26 23h4v1h-4zM36 23h2v1h-2zM0 24h2v1h-2zM4 24h3v1h-3zM10 24h5v1h-5zM17 24h1v1h-1zM19 24h6v1h-6zM29 24h1v1h-1zM31 24h1v1h-1zM37 24h1v1h-1zM39 24h2v1h-2zM0 25h3v1h-3zM7 25h2v1h-2zM14 25h1v1h-1zM17 25h2v1h-2zM22 25h2v1h-2zM25 25h3v1h-3zM29 25h2v1h-2zM34 25h4v1h-4zM40 25h1v1h-1zM0 26h1v1h-1zM2 26h1v1h-1zM4 26h3v1h-3zM8 26h8v1h-8zM18 26h1v1h-1zM20 26h1v1h-1zM22 26h2v1h-2zM25 26h1v1h-1zM27 26h1v1h-1zM34 26h2v1h-2zM37 26h1v1h-1zM39 26h2v1h-2zM1 27h1v1h-1zM4 27h2v1h-2zM9 27h1v1h-1zM11 27h3v1h-3zM16 27h3v1h-3zM21 27h1v1h-1zM23 27h1v1h-1zM26 27h5v1h-5zM34 27h2v1h-2zM37 27h1v1h-1zM40 27h1v1h-1zM2 28h2v1h-2zM5 28h2v1h-2zM10 28h1v1h-1zM15 28h1v1h-1zM17 28h1v1h-1zM20 28h3v1h-3zM29 28h1v1h-1zM31 28h3v1h-3zM39 28h1v1h-1zM0 29h1v1h-1zM3 29h3v1h-3zM10 29h2v1h-2zM13 29h1v1h-1zM16 29h1v1h-1zM18 29h2v1h-2zM21 29h2v1h-2zM24 29h7v1h-7zM34 29h5v1h-5zM40 29h1v1h-1zM2 30h1v1h-1zM4 30h1v1h-1zM6 30h4v1h-4zM15 30h2v1h-2zM19 30h1v1h-1zM23 30h3v1h-3zM27 30h1v1h-1zM29 30h2v1h-2zM33 30h2v1h-2zM40 30h1v1h-1zM2 31h1v1h-1zM4 31h1v1h-1zM7 31h2v1h-2zM10 31h1v1h-1zM12 31h2v1h-2zM15 31h3v1h-3zM19 31h5v1h-5zM29 31h6v1h-6zM37 31h1v1h-1zM39 31h2v1h-2zM0 32h5v1h-5zM6 32h1v1h-1zM10 32h1v1h-1zM13 32h5v1h-5zM20 32h3v1h-3zM24 32h1v1h-1zM29 32h1v1h-1zM32 32h6v1h-6zM39 32h1v1h-1zM8 33h1v1h-1zM11 33h3v1h-3zM16 33h3v1h-3zM20 33h1v1h-1zM23 33h2v1h-2zM26 33h3v1h-3zM31 33h2v1h-2zM36 33h1v1h-1zM40 33h1v1h-1zM0 34h7v1h-7zM8 34h1v1h-1zM12 34h1v1h-1zM14 34h3v1h-3zM18 34h1v1h-1zM20 34h8v1h-8zM29 34h1v1h-1zM31 34h2v1h-2zM34 34h1v1h-1zM36 34h3v1h-3zM40 34h1v1h-1zM0 35h1v1h-1zM6 35h1v1h-1zM9 35h2v1h-2zM12 35h4v1h-4zM19 35h3v1h-3zM23 35h1v1h-1zM25 35h1v1h-1zM27 35h1v1h-1zM29 35h4v1h-4zM36 35h1v1h-1zM40 35h1v1h-1zM0 36h1v1h-1zM2 36h3v1h-3zM6 36h1v1h-1zM8 36h5v1h-5zM15 36h2v1h-2zM20 36h1v1h-1zM25 36h1v1h-1zM29 36h1v1h-1zM31 36h7v1h-7zM0 37h1v1h-1zM2 37h3v1h-3zM6 37h1v1h-1zM10 37h3v1h-3zM14 37h2v1h-2zM18 37h1v1h-1zM22 37h3v1h-3zM26 37h2v1h-2zM29 37h5v1h-5zM35 37h1v1h-1zM37 37h1v1h-1zM39 37h1v1h-1zM0 38h1v1h-1zM2 38h3v1h-3zM6 38h1v1h-1zM10 38h9v1h-9zM21 38h1v1h-1zM23 38h2v1h-2zM26 38h2v1h-2zM29 38h1v1h-1zM37 38h1v1h-1zM40 38h1v1h-1zM0 39h1v1h-1zM6 39h1v1h-1zM10 39h2v1h-2zM13 39h1v1h-1zM16 39h3v1h-3zM20 39h3v1h-3zM27 39h1v1h-1zM29 39h2v1h-2zM32 39h1v1h-1zM34 39h1v1h-1zM36 39h2v1h-2zM39 39h2v1h-2zM0 40h7v1h-7zM8 40h3v1h-3zM12 40h2v1h-2zM17 40h1v1h-1zM19 40h6v1h-6zM26 40h1v1h-1zM29 40h1v1h-1zM32 40h1v1h-1zM36 40h2v1h-2zM39 40h1v1h-1z',
} as const;
