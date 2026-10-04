import { Inject, Injectable } from '@nestjs/common';
import type { BeforeApplicationShutdown, OnApplicationBootstrap } from '@nestjs/common';
import type { CommitNotifier } from '../persistence/commit-notifier.js';
import { COMMIT_NOTIFIER } from '../persistence/persistence.tokens.js';
import type { InProcessEventDispatcher } from './in-process-event-dispatcher.js';
import { EVENT_DISPATCHER } from './messaging.tokens.js';

/**
 * Starts the dispatcher after every module initialised (so every context registered its handlers and
 * Mongo is connected) and stops it before connections close. The first loop iteration is the startup sweep.
 */
@Injectable()
export class EventDispatcherLifecycle implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private unsubscribe: (() => void) | undefined;

  constructor(
    @Inject(EVENT_DISPATCHER) private readonly dispatcher: InProcessEventDispatcher,
    @Inject(COMMIT_NOTIFIER) private readonly notifier: CommitNotifier,
  ) {}

  onApplicationBootstrap(): void {
    this.unsubscribe = this.notifier.subscribe(() => this.dispatcher.nudge());
    this.dispatcher.start();
  }

  async beforeApplicationShutdown(): Promise<void> {
    this.unsubscribe?.();
    await this.dispatcher.stop();
  }
}
