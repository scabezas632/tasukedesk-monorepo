/** Application port behind `GET /v1/health/ready`. Rejects when a required dependency is unavailable. */
export interface ReadinessProbe {
  check(): Promise<void>;
}
