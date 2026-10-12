/** Application port behind `GET /v1/health/ready`. Rejects when a required dependency is unavailable. */
export interface ReadinessProbe {
  check(): Promise<void>;
}

/**
 * The readiness of the API: MongoDB first, then every dependency a context registered (the attachment store), one after the other. The first failure is the
 * answer, so a database that is down is never hidden behind a store that times out. Contexts register from their `onModuleInit`.
 */
export class ReadinessChecks implements ReadinessProbe {
  private readonly probes: ReadinessProbe[];

  constructor(first: ReadinessProbe) {
    this.probes = [first];
  }

  register(probe: ReadinessProbe): void {
    this.probes.push(probe);
  }

  async check(): Promise<void> {
    for (const probe of this.probes) await probe.check();
  }
}
