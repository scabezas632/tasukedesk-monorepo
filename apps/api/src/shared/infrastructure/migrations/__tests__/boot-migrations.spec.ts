import { describe, expect, it, vi } from 'vitest';
import { BootMigrations } from '../boot-migrations.js';

describe('BootMigrations', () => {
  it('runs the migrations at boot when MIGRATIONS_AUTO_RUN is on', async () => {
    const runner = { run: vi.fn(() => Promise.resolve({ applied: [] })) };
    await new BootMigrations(runner, { autoRun: true }).run();
    expect(runner.run).toHaveBeenCalledTimes(1);
  });

  it('leaves them to the migrate command when MIGRATIONS_AUTO_RUN is false', async () => {
    const runner = { run: vi.fn(() => Promise.resolve({ applied: [] })) };
    await new BootMigrations(runner, { autoRun: false }).run();
    expect(runner.run).not.toHaveBeenCalled();
  });
});
