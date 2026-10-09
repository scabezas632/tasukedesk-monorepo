import { REAL_STACK_ENV } from './support/real-stack.ts';
import { startRealStack } from './support/stack.ts';

/** Starts the real API stack (W5e) and hands the tests what it arranged through the environment of the run; stops it at the end. */
export default async function globalSetup(): Promise<() => Promise<void>> {
  const signingKeyPem = process.env['WIDGET_DEMO_SIGNING_KEY'];
  if (signingKeyPem === undefined) throw new Error('playwright.config.ts sets WIDGET_DEMO_SIGNING_KEY for the development host and this setup');
  const running = await startRealStack(signingKeyPem);
  process.env[REAL_STACK_ENV] = JSON.stringify(running.stack);
  return () => running.stop();
}
