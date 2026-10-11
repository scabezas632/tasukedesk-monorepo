// Healthcheck of the mongo service, run with the root user. Idempotent: initiates the replica set `rs0` the first
// time (one member, reachable as mongo:27017 inside the Compose network; more members can be added later) and
// exits non-zero until this member is the writable primary.
try {
  rs.status();
} catch (error) {
  if (error.codeName !== 'NotYetInitialized') throw error;
  rs.initiate({ _id: 'rs0', members: [{ _id: 0, host: 'mongo:27017' }] });
}
if (!db.hello().isWritablePrimary) quit(1);
