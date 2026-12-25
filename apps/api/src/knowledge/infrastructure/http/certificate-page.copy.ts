import type { CustomerLanguage } from '../../../shared/kernel/reply-settings.js';

/** The words of the public page of a certificate (ADR-0170 §7), for anybody who opens its link: most of them know neither the product nor its academy. */
export interface CertificatePageCopy {
  readonly certificate: string;
  readonly annulledCertificate: string;
  /** The title of the page, also where the link is shared. */
  readonly titled: (certificate: string, achieved: string) => string;
  /** Between the name of the person and what they did. */
  readonly passed: string;
  readonly completed: string;
  readonly examVersion: (number: number) => string;
  readonly authentic: (academy: string) => string;
  readonly annulled: (day: string) => string;
  /** What does not answer, and what to do about it: never why. */
  readonly unavailableTitle: string;
  readonly unavailable: string;
}

const COPY: Readonly<Record<CustomerLanguage, CertificatePageCopy>> = {
  es: {
    certificate: 'Certificado',
    annulledCertificate: 'Certificado anulado',
    titled: (certificate, achieved) => `${certificate}: ${achieved}`,
    passed: 'Aprobó',
    completed: 'Completó',
    examVersion: (number) => `Versión ${String(number)} del examen`,
    authentic: (academy) => `Es auténtico y sigue vigente. Lo emitió ${academy}.`,
    annulled: (day) => `Se anuló el ${day} y ya no es válido.`,
    unavailableTitle: 'Este certificado no está disponible',
    unavailable: 'Revisa que el enlace esté completo. También puede que ya no sea público: pregúntale a quien te lo compartió.',
  },
  en: {
    certificate: 'Certificate',
    annulledCertificate: 'Annulled certificate',
    titled: (certificate, achieved) => `${certificate}: ${achieved}`,
    passed: 'Passed',
    completed: 'Completed',
    examVersion: (number) => `Version ${String(number)} of the exam`,
    authentic: (academy) => `It is authentic and still valid. Issued by ${academy}.`,
    annulled: (day) => `It was annulled on ${day} and is no longer valid.`,
    unavailableTitle: 'This certificate is not available',
    unavailable: 'Check that the link is complete. It may also be no longer public: ask whoever shared it with you.',
  },
};

export const certificateCopyOf = (locale: CustomerLanguage): CertificatePageCopy => COPY[locale];
