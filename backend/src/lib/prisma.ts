import { PrismaClient } from '@prisma/client';
import { config } from './config';

// Reuse one client across tsx hot reloads in development.
const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

export const prisma =
  globalForPrisma.prisma ??
  new PrismaClient({ log: config.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'] });

if (!config.isProd) globalForPrisma.prisma = prisma;
