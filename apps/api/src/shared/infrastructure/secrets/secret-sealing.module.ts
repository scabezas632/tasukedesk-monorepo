import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import type { ConfigType } from '@nestjs/config';
import type { SecretSealer } from '../../application/secret-sealer.js';
import { EnvelopeSecretSealer, UnconfiguredSecretSealer } from './envelope-secret-sealer.js';
import { LocalKeyring } from './local-keyring.js';
import { secretSealingConfig } from './secret-sealing.config.js';
import type { SecretSealingConfig } from './secret-sealing.config.js';
import { KEYED_HASHER, SECRET_SEALER } from './secrets.tokens.js';
import { createKeyedHasher } from './keyed-hasher.js';

/** The sealer of the installation: the envelope over its keyring, or the one that refuses when no master key is configured. */
export function createSecretSealer(config: SecretSealingConfig): SecretSealer {
  return config.keyring === undefined ? new UnconfiguredSecretSealer() : new EnvelopeSecretSealer(new LocalKeyring(config.keyring));
}

/** Recoverable secrets at rest (ADR-0046 §4), and the keyed hash derived from the same key. A KMS adapter would replace the local keyring here, behind the same `KeyWrapper`. */
@Module({
  imports: [ConfigModule.forFeature(secretSealingConfig)],
  providers: [
    { provide: SECRET_SEALER, useFactory: (config: ConfigType<typeof secretSealingConfig>) => createSecretSealer(config), inject: [secretSealingConfig.KEY] },
    { provide: KEYED_HASHER, useFactory: (config: ConfigType<typeof secretSealingConfig>) => createKeyedHasher(config), inject: [secretSealingConfig.KEY] },
  ],
  exports: [SECRET_SEALER, KEYED_HASHER],
})
export class SecretSealingModule {}
