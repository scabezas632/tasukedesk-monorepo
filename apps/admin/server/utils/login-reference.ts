import { randomInt } from 'node:crypto';
import { LOGIN_REFERENCE_ALPHABET, LOGIN_REFERENCE_LENGTH } from '../../shared/utils/login-reference';

/**
 * A fresh reference for a refused sign-in: each character drawn on its own from Node's cryptographic generator over the whole alphabet (`randomInt` is uniform, no modulo
 * bias). It takes no input: nothing about the identity, the session, the address or the time shapes it, so it tells nothing to whoever reads it and cannot be guessed.
 */
export function newLoginReference(): string {
  let reference = '';
  for (let i = 0; i < LOGIN_REFERENCE_LENGTH; i++) reference += LOGIN_REFERENCE_ALPHABET[randomInt(LOGIN_REFERENCE_ALPHABET.length)];
  return reference;
}

/** Proposal 3, option A: only the refused sign-in (`AUTHENTICATION_FAILED`, whatever the case behind it) gets a reference; every other code already says its reason. */
export const referenceFor = (code: string): string | undefined => (code === 'AUTHENTICATION_FAILED' ? newLoginReference() : undefined);

/**
 * The BFF's one log line for a failed sign-in: a constant key, the code, the internal reason when the BFF has one (`organization_mismatch`, `not_an_agent`) and the reference the
 * page shows, so the reference finds the line. Constants and the random reference only: never an e-mail, a name, a token, a subject or the state.
 */
export function loginFailureLine(key: 'login_failed' | 'login_start_failed', code: string, details: { readonly reason?: string; readonly reference?: string }): string {
  let line = `${key} code=${code}`;
  if (details.reason !== undefined) line += ` reason=${details.reason}`;
  if (details.reference !== undefined) line += ` reference=${details.reference}`;
  return line;
}

/**
 * A failed sign-in as the BFF reports it: the reference it draws (for a refused sign-in only) and the log line that carries it, so the redirect and the log are built from the
 * same value and cannot drift apart.
 */
export function loginFailure(key: 'login_failed' | 'login_start_failed', code: string, reason?: string): { readonly reference?: string; readonly line: string } {
  const reference = referenceFor(code);
  return { ...(reference === undefined ? {} : { reference }), line: loginFailureLine(key, code, { ...(reason === undefined ? {} : { reason }), ...(reference === undefined ? {} : { reference }) }) };
}
