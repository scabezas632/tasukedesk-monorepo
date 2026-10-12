import { describe, expect, it } from 'vitest';
import { DoctorStatus, finding } from '../doctor-finding.js';
import type { DoctorFinding } from '../doctor-finding.js';
import { NOTES, PROBLEMS } from '../doctor-messages.js';
import { exitCodeOf, formatReport, summaryOf } from '../doctor-report.js';

const ok = finding('mongodb', DoctorStatus.OK, 'MONGO_READY', { version: '8.2.1', replicaSet: 'rs0', latencyMs: 3, atlas: false });
const warn = finding('migrations', DoctorStatus.WARN, 'MIGRATIONS_PENDING', { pending: 2 });
const fail = finding('mongodb', DoctorStatus.FAIL, 'MONGO_NOT_REPLICA_SET', { version: '8.2.1' });
const skip = finding('public-url', DoctorStatus.SKIP, 'PUBLIC_URL_LOCAL', { publicUrl: 'http://localhost:3001' });

describe('the doctor report', () => {
  it.each<[string, DoctorFinding[], number]>([
    ['every check passed', [ok, skip], 0],
    ['warnings only', [ok, warn], 2],
    ['a failure among warnings', [ok, warn, fail], 1],
    ['nothing ran', [], 0],
  ])('exits by severity: %s → %i', (_, findings, expected) => {
    expect(exitCodeOf(findings)).toBe(expected);
  });

  it('exits 0 on warnings only when the caller allows them (helm test), never on a failure', () => {
    expect(exitCodeOf([ok, warn], { allowWarnings: true })).toBe(0);
    expect(exitCodeOf([warn, fail], { allowWarnings: true })).toBe(1);
  });

  it('prints every problem with its cause and its fix, and one machine summary line last', () => {
    const report = formatReport([ok, warn, fail, skip], { allowWarnings: false });
    const lines = report.trimEnd().split('\n');

    expect(report).toContain('[FALLA]');
    expect(report).toContain('[AVISO]');
    expect(report).toContain('MONGO_NOT_REPLICA_SET');
    expect(report).toMatch(/Causa: .+/);
    expect(report).toMatch(/Solución: .+/);
    const summary = JSON.parse(lines.at(-1)?.replace(/^DOCTOR_SUMMARY /, '') ?? '');
    expect(summary).toEqual({
      status: 'fail',
      exitCode: 1,
      counts: { ok: 1, warn: 1, fail: 1, skip: 1 },
      problems: [
        { check: 'migrations', status: 'warn', code: 'MIGRATIONS_PENDING' },
        { check: 'mongodb', status: 'fail', code: 'MONGO_NOT_REPLICA_SET' },
      ],
    });
  });

  it('summarizes an all-good run as ok', () => {
    expect(summaryOf([ok, skip], { allowWarnings: false })).toMatchObject({ status: 'ok', exitCode: 0, problems: [] });
    expect(summaryOf([ok, warn], { allowWarnings: true })).toMatchObject({ status: 'warn', exitCode: 0 });
  });

  it('prints the facts of a finding, lists one per line', () => {
    const report = formatReport([finding('sign-in', DoctorStatus.OK, 'PROVIDER_DISCOVERED', { provider: 'google', redirectUris: ['https://desk.example.com/auth/oidc/callback'] })], { allowWarnings: false });

    expect(report).toContain('google');
    expect(report).toContain('https://desk.example.com/auth/oidc/callback');
  });

  it('does not repeat below a problem the facts its cause already says', () => {
    const report = formatReport([finding('configuration', DoctorStatus.FAIL, 'CONFIG_INVALID', { variables: ['MONGODB_URI', 'PUBLIC_URL'], where: ['TRUSTED_PROXIES: entry 2'] })], { allowWarnings: false });

    expect(report).toContain('MONGODB_URI, PUBLIC_URL');
    expect(report).not.toContain('variables:');
    expect(report).toContain('TRUSTED_PROXIES: entry 2');
  });

  it('prints every fact the sentences do not render, even one whose value happens to appear in them', () => {
    const report = formatReport([finding('clock', DoctorStatus.OK, 'CLOCK_IN_SYNC', { skewMs: 1, attempts: 1 })], { allowWarnings: false });

    expect(report).toContain('attempts: 1');
    expect(report).not.toContain('skewMs: 1');
  });

  it('has a cause and a fix for every problem code, and a text for every note', () => {
    for (const [code, message] of Object.entries(PROBLEMS)) {
      expect(message.text({}).length, code).toBeGreaterThan(0);
      expect(message.cause({}).length, code).toBeGreaterThan(0);
      expect(message.fix({}).length, code).toBeGreaterThan(0);
    }
    for (const [code, message] of Object.entries(NOTES)) expect(message.text({}).length, code).toBeGreaterThan(0);
  });
});
