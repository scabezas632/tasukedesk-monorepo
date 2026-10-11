// Healthcheck of the mongo service, run with `mongosh --nodb`: it signs in as the root user with the credentials of
// the container's environment, so the password never appears on a command line (the process list of the host shows
// those). Idempotent: initiates the replica set `rs0` the first time (one member, reachable as mongo:27017 inside the
// Compose network; more members can be added later) and exits non-zero until this member is the writable primary.
db = connect('mongodb://127.0.0.1:27017/admin?directConnection=true');
db.auth(process.env.MONGO_INITDB_ROOT_USERNAME, process.env.MONGO_INITDB_ROOT_PASSWORD);
try {
  rs.status();
} catch (error) {
  if (error.codeName !== 'NotYetInitialized') throw error;
  rs.initiate({ _id: 'rs0', members: [{ _id: 0, host: 'mongo:27017' }] });
}
if (!db.hello().isWritablePrimary) quit(1);
