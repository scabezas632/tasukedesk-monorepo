// Runs once, on an empty data volume (docker-entrypoint-initdb.d), right after the root user is created: the
// application's own user, limited to read and write on its two databases, the organization database and the
// directory (`<database>_directory`, ADR-0030 §3).
const database = process.env.TASUKE_DATABASE;
const user = process.env.MONGO_APP_USERNAME;
const pwd = process.env.MONGO_APP_PASSWORD;
if (!database || !user || !pwd) {
  throw new Error('TASUKE_DATABASE, MONGO_APP_USERNAME and MONGO_APP_PASSWORD are required');
}
db.getSiblingDB('admin').createUser({
  user,
  pwd,
  roles: [
    { role: 'readWrite', db: database },
    { role: 'readWrite', db: `${database}_directory` },
  ],
});
