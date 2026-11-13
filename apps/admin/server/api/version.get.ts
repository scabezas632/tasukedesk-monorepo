/**
 * The installed version, for the foot of the rail. Not in `PUBLIC_API`: the auth gate answers 401 to an anonymous caller before this runs, so the version never reaches
 * anyone who is not signed in (it is kept in the private runtimeConfig, out of every page payload).
 */
export default defineEventHandler((event) => ({ version: useRuntimeConfig(event).version }));
