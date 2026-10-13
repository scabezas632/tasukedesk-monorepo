import { Inject, Injectable } from '@nestjs/common';
import type { BeforeApplicationShutdown, OnApplicationBootstrap } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { tenancyConfig, TenancyMode } from '../../../shared/infrastructure/tenancy/tenancy.config.js';
import { INSTALLATION_SLACK_APP, SLACK_CONNECTION_SUPERVISOR } from '../../slack.tokens.js';
import type { InstallationSlackApp } from '../installation-slack-app.js';
import { slackConfig } from '../slack.config.js';
import { SLACK_CONNECTION_RENEW_MS } from './slack-connection.supervisor.js';
import type { SlackConnectionSupervisor } from './slack-connection.supervisor.js';

/**
 * Runs the supervisor of the Socket Mode connection (ADR-0054 §4) once every module initialised: a tick every 20 s (the lease renewal) and one more each
 * time the tokens change, so a save from the panel connects at once. Only in a self-hosted installation, and where `SLACK_SOCKET_MODE_ENABLED` lets this
 * process compete. On shutdown the connection closes and the lease is freed for another replica.
 */
@Injectable()
export class SlackConnectionLifecycle implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private timer: NodeJS.Timeout | undefined;
  private started = false;

  constructor(
    @Inject(SLACK_CONNECTION_SUPERVISOR) private readonly supervisor: Pick<SlackConnectionSupervisor, 'tick' | 'stop'>,
    @Inject(INSTALLATION_SLACK_APP) private readonly app: Pick<InstallationSlackApp, 'onChange'>,
    @Inject(slackConfig.KEY) private readonly config: ConfigType<typeof slackConfig>,
    @Inject(tenancyConfig.KEY) private readonly tenancy: ConfigType<typeof tenancyConfig>,
  ) {}

  onApplicationBootstrap(): void {
    if (!this.config.socketMode || this.tenancy.mode !== TenancyMode.SINGLE) return;
    this.started = true;
    this.app.onChange(() => void this.supervisor.tick());
    void this.supervisor.tick();
    this.timer = setInterval(() => void this.supervisor.tick(), SLACK_CONNECTION_RENEW_MS);
    this.timer.unref();
  }

  async beforeApplicationShutdown(): Promise<void> {
    clearInterval(this.timer);
    if (this.started) await this.supervisor.stop();
  }
}
