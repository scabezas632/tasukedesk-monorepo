import { z } from 'zod';

/**
 * ADR-0052: whether a self-hosted installation still waits for its first administrator (`UNCLAIMED`: the panel offers «Configurar Tasuke», claimed with the setup code
 * the API wrote to its log) or has one (`CLAIMED`). Single mode only.
 */
export const installationSetupSchema = z.object({ status: z.enum(['UNCLAIMED', 'CLAIMED']) }).meta({ id: 'InstallationSetup' });
export type InstallationSetup = z.infer<typeof installationSetupSchema>;
