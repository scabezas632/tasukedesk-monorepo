/** How one check of the installation came out (the statuses of `doctor`). `skip`: it could not run, or does not apply. */
export type DiagnosisStatus = 'ok' | 'warn' | 'fail' | 'skip';

/** A fact of a finding: names, counts, versions and addresses of the installation. Never a secret value (a key, a password, a connection string). */
export type DiagnosisFact = string | number | boolean | readonly string[];

/**
 * One finding of the install diagnosis as the administrator reads it (ADR-0052 §5): the stable `code` of `doctor`, the title of its check, its sentence and, for a problem,
 * its cause and its fix; `facts` are those no sentence says (the redirect URIs to authorize, for example).
 */
export interface DiagnosisFinding {
  readonly check: string;
  readonly status: DiagnosisStatus;
  readonly code: string;
  readonly title: string;
  readonly text: string;
  readonly cause?: string | undefined;
  readonly fix?: string | undefined;
  readonly facts: Readonly<Record<string, DiagnosisFact>>;
}

/** Application port: the checks of `doctor`, run in this process on the API's own configuration. Expensive (network probes): the caller caches it. */
export interface InstallationDiagnosis {
  run(): Promise<readonly DiagnosisFinding[]>;
}
