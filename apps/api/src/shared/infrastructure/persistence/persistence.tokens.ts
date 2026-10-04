/** Injection tokens of the Mongo infrastructure (wiring only). */
export const MONGO_CONNECTION = Symbol('MongoConnection');
export const COMMIT_NOTIFIER = Symbol('CommitNotifier');
export const UNIT_OF_WORK = Symbol('UnitOfWork');
export const READINESS_PROBE = Symbol('ReadinessProbe');
