/**
 * Empties the end-to-end database before a Playwright run (frontend/playwright.config.ts runs
 * `prisma migrate deploy` and then this). It refuses to touch any database whose name does not end
 * in `_e2e`, so a misconfigured DATABASE_URL can never wipe development or production data.
 */
import { PrismaClient } from '@prisma/client';

async function main() {
  const url = new URL(process.env.DATABASE_URL ?? '');
  const database = url.pathname.replace(/^\//, '');
  if (!database.endsWith('_e2e')) {
    throw new Error(`Refusing to empty "${database}": the E2E database name must end in _e2e`);
  }
  const prisma = new PrismaClient();
  try {
    const rows = await prisma.$queryRawUnsafe<Array<{ name: string }>>(
      "SELECT table_name AS name FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name <> '_prisma_migrations'",
    );
    await prisma.$transaction([
      prisma.$executeRawUnsafe('SET FOREIGN_KEY_CHECKS = 0'),
      ...rows.map((r) => prisma.$executeRawUnsafe(`DELETE FROM \`${r.name}\``)),
      prisma.$executeRawUnsafe('SET FOREIGN_KEY_CHECKS = 1'),
    ]);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
