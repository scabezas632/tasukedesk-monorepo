import type { Model } from 'mongoose';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option } from '../../../shared/kernel/result.js';
import type { SealedSecret } from '../../../shared/kernel/sealed-secret.js';
import { TenantId } from '../../../shared/kernel/tenant-id.js';
import type { SignInAttempt, SignInAttemptStore } from '../../application/ports/oidc-sign-in.js';
import type { SignInAttemptDoc } from './sign-in-attempt.schema.js';

/** `SignInAttemptStore` over the directory database. Consuming is one `findOneAndDelete` on the digest and the expiry: of two returns with one state, one wins. */
export class MongoSignInAttemptStore implements SignInAttemptStore {
  constructor(private readonly model: Model<SignInAttemptDoc>) {}

  async save(attempt: SignInAttempt): Promise<void> {
    await this.model.create([
      {
        _id: attempt.stateHash,
        tenantId: toBinary(attempt.tenantId),
        providerId: toBinary(attempt.providerId),
        redirectUri: attempt.redirectUri,
        nonceHash: attempt.nonceHash,
        codeVerifier: attempt.codeVerifier,
        createdAt: attempt.createdAt,
        expiresAt: attempt.expiresAt,
      },
    ]);
  }

  async consume(stateHash: string, now: Date): Promise<Option<SignInAttempt>> {
    const doc = await this.model.findOneAndDelete({ _id: stateHash, expiresAt: { $gt: now } }).lean<SignInAttemptDoc>().exec();
    if (doc === null) return None;
    return Some({
      stateHash: doc._id,
      tenantId: TenantId(fromBinary(doc.tenantId)),
      providerId: fromBinary(doc.providerId),
      redirectUri: doc.redirectUri,
      nonceHash: doc.nonceHash,
      codeVerifier: doc.codeVerifier as SealedSecret,
      createdAt: doc.createdAt,
      expiresAt: doc.expiresAt,
    });
  }
}
