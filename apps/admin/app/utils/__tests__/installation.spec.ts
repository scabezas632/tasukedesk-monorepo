import { describe, expect, it } from 'vitest';
import type { FirstSteps, InstallationFinding } from '@tasuke/sdk';
import { checksOf, copyableFacts, pendingSteps, STEP_LINKS } from '../installation';

const finding = (check: string, status: InstallationFinding['status'], code = 'X', facts: InstallationFinding['facts'] = {}): InstallationFinding => ({ check, status, code, title: check.toUpperCase(), text: code, facts });

describe('the checks of the «Instalación» page', () => {
  it('groups the findings by check in the order doctor ran them, each with its worst outcome', () => {
    const checks = checksOf([finding('mongodb', 'ok'), finding('sign-in', 'ok'), finding('sign-in', 'fail'), finding('mongodb', 'warn'), finding('public-url', 'skip')]);

    expect(checks.map(({ check, title, status, findings }) => [check, title, status, findings.length])).toEqual([
      ['mongodb', 'MONGODB', 'warn', 2],
      ['sign-in', 'SIGN-IN', 'fail', 2],
      ['public-url', 'PUBLIC-URL', 'skip', 1],
    ]);
  });

  it('counts a check that only skipped as skipped, and one with a pass and a skip as passed', () => {
    expect(checksOf([finding('mailboxes', 'ok'), finding('mailboxes', 'skip')])[0]?.status).toBe('ok');
  });
});

describe('the facts of a finding', () => {
  it('offers to copy the addresses (one per line), and says the rest as text', () => {
    const facts = copyableFacts({ redirectUris: ['https://desk.example.com/auth/oidc/callback'], redirectUri: 'https://desk.example.com/mailboxes/callback', kind: 'OIDC', mailboxes: 2, flags: ['a', 'b'] });

    expect(facts).toEqual([
      { key: 'redirectUris', copy: ['https://desk.example.com/auth/oidc/callback'], text: undefined },
      { key: 'redirectUri', copy: ['https://desk.example.com/mailboxes/callback'], text: undefined },
      { key: 'kind', copy: [], text: 'OIDC' },
      { key: 'mailboxes', copy: [], text: '2' },
      { key: 'flags', copy: [], text: 'a, b' },
    ]);
  });
});

describe('the first steps', () => {
  const steps = (done: Record<string, boolean>): FirstSteps => ({
    dismissed: false,
    steps: (['CREATE_PRODUCT', 'CONNECT_MAILBOX', 'ENABLE_JIT', 'REVIEW_TRIAGE', 'INVITE_AGENTS'] as const).map((id) => ({ id, done: done[id] ?? false })),
    justInTime: { emailDomain: 'acme.example.com', publicDomain: false, providers: [] },
  });

  it('counts what is left, ignoring steps a newer API adds that this panel does not know', () => {
    const answer = steps({ CREATE_PRODUCT: true, ENABLE_JIT: true });
    expect(pendingSteps(answer)).toBe(3);
    expect(pendingSteps({ ...answer, steps: [...answer.steps, { id: 'SOMETHING_NEW' as never, done: false }] })).toBe(3);
  });

  it('sends each step to the screen where it is done', () => {
    expect(STEP_LINKS).toEqual({ CREATE_PRODUCT: '/platform/products', CONNECT_MAILBOX: '/platform/mailboxes', ENABLE_JIT: '/platform/identity-providers', REVIEW_TRIAGE: '/triage', INVITE_AGENTS: '/platform/agents' });
  });
});
