import { prisma } from '../../src/lib/prisma';

let tables: string[] | undefined;

/** Empties every application table in the test database. */
export async function resetDb() {
  if (!tables) {
    const rows = await prisma.$queryRawUnsafe<Array<{ name: string }>>(
      "SELECT table_name AS name FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name <> '_prisma_migrations'",
    );
    tables = rows.map((r) => r.name);
  }
  // DELETE is much faster than TRUNCATE on InnoDB for the handful of rows tests create.
  await prisma.$transaction([
    prisma.$executeRawUnsafe('SET FOREIGN_KEY_CHECKS = 0'),
    ...tables.map((t) => prisma.$executeRawUnsafe(`DELETE FROM \`${t}\``)),
    prisma.$executeRawUnsafe('SET FOREIGN_KEY_CHECKS = 1'),
  ]);
}

export { prisma };
