const { config } = require('./config/env');
const { prisma } = require('./config/db');
const { ensureStorageDir } = require('./services/document.service');
const app = require('./app');

async function start() {
  await ensureStorageDir();
  await prisma.$connect();

  const server = app.listen(config.port, () => {
    console.log(`DocVerify server running at ${config.appBaseUrl}`);
  });

  const shutdown = async () => {
    server.close(async () => {
      await prisma.$disconnect();
      process.exit(0);
    });
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

start().catch((err) => {
  console.error('Failed to start DocVerify server:', err);
  process.exit(1);
});
