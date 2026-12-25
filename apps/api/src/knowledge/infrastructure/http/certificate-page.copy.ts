import type { CustomerLanguage } from '../../../shared/kernel/reply-settings.js';

/** The words of the public page of a certificate (ADR-0170 §7), for anybody who opens its link: most of them know neither the product nor its academy. */
export interface CertificatePageCopy {
  readonly certificate: string;
  readonly annulledCertificate: string;
  /** The title of the page, also where the link is shared. */
  readonly titled: (certificate: string, achieved: string) => string;
  /** What the page says first of a valid one, and then of an annulled one. */
  readonly authentic: string;
  readonly issuedBy: (academy: string) => string;
  readonly withdrawn: string;
  readonly since: (day: string) => string;
  /** What the preview of a link says of an annulled one. */
  readonly annulled: (day: string) => string;
  /** On the sheet. */
  readonly certifies: string;
  readonly passed: string;
  readonly completed: string;
  readonly examVersion: (number: number) => string;
  readonly date: string;
  readonly issuer: string;
  readonly stamp: string;
  /** Beside the code, in two parts: a phone writes each on its line. */
  readonly check: string;
  readonly checkAt: (host: string) => string;
  /** What does not answer, and what to do about it, in order: never why. */
  readonly unavailableTitle: string;
  readonly unavailableSteps: readonly string[];
}

const COPY: Readonly<Record<CustomerLanguage, CertificatePageCopy>> = {
  es: {
    certificate: 'Certificado',
    annulledCertificate: 'Certificado anulado',
    titled: (certificate, achieved) => `${certificate}: ${achieved}`,
    authentic: 'Es auténtico y sigue vigente',
    issuedBy: (academy) => `Lo emitió ${academy}.`,
    withdrawn: 'Este certificado fue anulado',
    since: (day) => `Desde el ${day} ya no es válido.`,
    annulled: (day) => `Se anuló el ${day} y ya no es válido.`,
    certifies: 'Se certifica que',
    passed: 'aprobó',
    completed: 'completó',
    examVersion: (number) => `Versión ${String(number)} del examen`,
    date: 'Fecha',
    issuer: 'Emisor',
    stamp: 'Anulado',
    check: 'Comprueba que es auténtico',
    checkAt: (host) => `en ${host}`,
    unavailableTitle: 'Este certificado no está disponible',
    unavailableSteps: ['Revisa que el enlace esté completo.', 'Si está bien, pregúntale a quien te lo compartió: puede que ya no sea público.'],
  },
  en: {
    certificate: 'Certificate',
    annulledCertificate: 'Annulled certificate',
    titled: (certificate, achieved) => `${certificate}: ${achieved}`,
    authentic: 'It is authentic and still valid',
    issuedBy: (academy) => `Issued by ${academy}.`,
    withdrawn: 'This certificate was annulled',
    since: (day) => `It has not been valid since ${day}.`,
    annulled: (day) => `It was annulled on ${day} and is no longer valid.`,
    certifies: 'This certifies that',
    passed: 'passed',
    completed: 'completed',
    examVersion: (number) => `Version ${String(number)} of the exam`,
    date: 'Date',
    issuer: 'Issued by',
    stamp: 'Annulled',
    check: 'Check that it is authentic',
    checkAt: (host) => `at ${host}`,
    unavailableTitle: 'This certificate is not available',
    unavailableSteps: ['Check that the link is complete.', 'If it is, ask whoever shared it with you: it may no longer be public.'],
  },
};

export const certificateCopyOf = (locale: CustomerLanguage): CertificatePageCopy => COPY[locale];
