const mongoose = require('mongoose');
const config = require('./env');

// Fail fast instead of silently queueing queries when the DB is down;
// the error handler turns those failures into 503 responses.
mongoose.set('bufferCommands', false);
mongoose.set('strictQuery', true);

async function connectDB(uri = config.mongoUri) {
  await mongoose.connect(uri, {
    dbName: config.dbName, // explicit, so a URI without a db path never lands in "test"
    maxPoolSize: 50,
    serverSelectionTimeoutMS: 5000,
  });
  // Build declared indexes (unique constraints matter for correctness).
  await Promise.all(Object.values(mongoose.models).map((model) => model.syncIndexes()));
  return mongoose.connection;
}

async function disconnectDB() {
  await mongoose.disconnect();
}

module.exports = { connectDB, disconnectDB };
