import { describe, expect, it } from 'vitest';
import { TenancyMode } from '../../../../shared/infrastructure/tenancy/tenancy.config.js';
import type { TenancyConfig } from '../../../../shared/infrastructure/tenancy/tenancy.config.js';
import { DEFAULT_SLACK_CONFIG } from '../../slack.config.js';
import { SlackConnectionLifecycle } from '../slack-connection.lifecycle.js';

class Recorder {
  ticks = 0;
  stops = 0;
  listener: (() => void) | undefined;
  tick = (): Promise<void> => Promise.resolve(void (this.ticks += 1));
  stop = (): Promise<void> => Promise.resolve(void (this.stops += 1));
  onChange = (listener: () => void): void => void (this.listener = listener);
}

const tenancy = (mode: TenancyMode): TenancyConfig => ({ mode, reservedSlugs: [], defaultTenantName: 'Default' });

describe('the Slack connection lifecycle', () => {
  it('supervises the connection at boot and again each time the tokens change, then stops it on shutdown', async () => {
    const recorder = new Recorder();
    const lifecycle = new SlackConnectionLifecycle(recorder, recorder, DEFAULT_SLACK_CONFIG, tenancy(TenancyMode.SINGLE));

    lifecycle.onApplicationBootstrap();
    recorder.listener?.();
    await lifecycle.beforeApplicationShutdown();

    expect([recorder.ticks, recorder.stops]).toEqual([2, 1]);
  });

  it.each([
    ['a process that must not hold it (SLACK_SOCKET_MODE_ENABLED=false)', { ...DEFAULT_SLACK_CONFIG, socketMode: false }, TenancyMode.SINGLE],
    ['a hosted installation (ADR-0054 §7)', DEFAULT_SLACK_CONFIG, TenancyMode.HOSTED],
  ])('never competes for the connection in %s', async (_, config, mode) => {
    const recorder = new Recorder();
    const lifecycle = new SlackConnectionLifecycle(recorder, recorder, config, tenancy(mode));

    lifecycle.onApplicationBootstrap();
    await lifecycle.beforeApplicationShutdown();

    expect([recorder.ticks, recorder.stops, recorder.listener]).toEqual([0, 0, undefined]);
  });
});
