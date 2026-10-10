/** Injection tokens of the Mongo infrastructure (wiring only). */
export const MONGO_CONNECTION = Symbol('MongoConnection');
/** The database of the global directory (ADR-0030 §3) on the same client: `useDb` of `MONGO_CONNECTION`. */
export const DIRECTORY_CONNECTION = Symbol('DirectoryConnection');
export const COMMIT_NOTIFIER = Symbol('CommitNotifier');
export const UNIT_OF_WORK = Symbol('UnitOfWork');
export const READINESS_PROBE = Symbol('ReadinessProbe');
