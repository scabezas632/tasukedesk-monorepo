import { describe, expect, it } from 'vitest';
import { InvalidEnvironmentError } from '../../../../config/env.js';
import { DEFAULT_METRICS_CONFIG, parseMetricsEnv } from '../metrics.config.js';

function refusedVariables(env: NodeJS.ProcessEnv): readonly string[] | string {
  try {
    parseMetricsEnv(env);
    return 'accepted';
  } catch (error) {
    return error instanceof InvalidEnvironmentError ? error.variables : 'another error';
  }
}

describe('metrics environment (SP-14, docs/14)', () => {
  it('is off by default: no port opens and no gauge queries the database until an operator turns it on', () => {
    expect(parseMetricsEnv({})).toEqual({ enabled: false, port: 9464, host: '0.0.0.0' });
    expect(DEFAULT_METRICS_CONFIG).toEqual({ enabled: false, port: 9464, host: '0.0.0.0' });
  });

  it.each([
    ['true', true],
    [' TRUE ', true],
    ['false', false],
    ['', false],
  ])('reads METRICS_ENABLED=%j as %s', (value, enabled) => {
    expect(parseMetricsEnv({ METRICS_ENABLED: value }).enabled).toBe(enabled);
  });

  it('reads the port and the host of the metrics server', () => {
    expect(parseMetricsEnv({ METRICS_ENABLED: 'true', METRICS_PORT: '9100', METRICS_HOST: '127.0.0.1' })).toEqual({ enabled: true, port: 9100, host: '127.0.0.1' });
  });

  it.each([
    [{ METRICS_ENABLED: 'yes' }, ['METRICS_ENABLED']],
    [{ METRICS_PORT: '0' }, ['METRICS_PORT']],
    [{ METRICS_PORT: '70000' }, ['METRICS_PORT']],
    [{ METRICS_PORT: '9464x' }, ['METRICS_PORT']],
    [{ METRICS_HOST: 'not a host' }, ['METRICS_HOST']],
  ])('refuses %j, naming the variable only', (env, variables) => {
    expect(refusedVariables(env)).toEqual(variables);
  });

  it('refuses a metrics port that is the port of the API: the metrics are never served on the routed port', () => {
    expect(refusedVariables({ METRICS_PORT: '3000' })).toEqual(['METRICS_PORT']);
    expect(refusedVariables({ PORT: '8080', METRICS_PORT: '8080' })).toEqual(['METRICS_PORT']);
    expect(refusedVariables({ PORT: '8080', METRICS_PORT: '3000' })).toBe('accepted');
  });
});
