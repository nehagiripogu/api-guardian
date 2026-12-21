// Demo data seeding is filled in as features land (Phase 2 adds the admin user).
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

async function main() {
  const users = await prisma.user.count();
  console.log(`Seed check OK — ${users} user(s) in database.`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
