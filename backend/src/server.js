const config = require('./config/env');
const app = require('./app');
const { connectDB, disconnectDB } = require('./config/db');
const { startExpirationWorker } = require('./workers/expirationWorker');

async function start() {
  try {
    await connectDB();
    console.log('[db] connected to MongoDB');
  } catch (err) {
    console.error('[db] connection failed:', err.message);
    process.exit(1);
  }

  const stopWorker = startExpirationWorker();
  const server = app.listen(config.port, () => console.log(`[api] listening on http://localhost:${config.port}`));
  server.on('error', (err) => {
    console.error(`[api] cannot listen on port ${config.port}: ${err.code || err.message}`);
    process.exit(1);
  });

  const shutdown = async (signal) => {
    console.log(`[api] ${signal} received, shutting down`);
    stopWorker();
    server.close(async () => {
      await disconnectDB();
      process.exit(0);
    });
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

start();
