import { createApp } from './app';
import { config } from './lib/config';
import { logger } from './lib/logger';
import { prisma } from './lib/prisma';
import { startDeliveryWorker } from './modules/webhooks/service';

const server = createApp().listen(config.PORT, () => {
  logger.info(`API Guardian backend listening on http://localhost:${config.PORT}`);
});
startDeliveryWorker();

async function shutdown(signal: string) {
  logger.info(`${signal} received, shutting down`);
  server.close();
  await prisma.$disconnect();
  process.exit(0);
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
