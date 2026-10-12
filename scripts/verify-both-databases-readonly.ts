import { PrismaClient } from '@prisma/client';
import fs from 'fs';
import dotenv from 'dotenv';

async function checkDatabases() {
  console.log('=====================================================');
  console.log('STEP 1: READ-ONLY VERIFICATION OF DEV & PROD DATABASES');
  console.log('=====================================================');

  const prodUrl = process.env.DATABASE_URL || '';
  const devEnvContent = fs.readFileSync('.env', 'utf8');
  const devEnvParsed = dotenv.parse(devEnvContent);
  const devUrl = devEnvParsed.DATABASE_URL || '';

  const prodHost = prodUrl.match(/@([^/?:]+)/)?.[1] || 'UNKNOWN';
  const devHost = devUrl.match(/@([^/?:]+)/)?.[1] || 'UNKNOWN';

  console.log('Development Host Endpoint:', devHost);
  console.log('Production Host Endpoint: ', prodHost);

  if (!devHost.includes('ep-dry-boat-b30pk4b2')) {
    throw new Error('DEV host does not match expected development endpoint ep-dry-boat-b30pk4b2');
  }
  if (!prodHost.includes('ep-flat-dawn-b3ds97mz')) {
    throw new Error('PROD host does not match expected production endpoint ep-flat-dawn-b3ds97mz');
  }

  const devPrisma = new PrismaClient({
    datasources: { db: { url: devUrl } }
  });

  const prodPrisma = new PrismaClient({
    datasources: { db: { url: prodUrl } }
  });

  try {
    // -----------------------------------------------------------------
    // 1. DEVELOPMENT DATABASE VERIFICATION
    // -----------------------------------------------------------------
    console.log('\n--- 1. Development Database Check (ep-dry-boat-b30pk4b2) ---');
    const devMigrations: any[] = await devPrisma.$queryRawUnsafe(
      'SELECT migration_name, finished_at FROM _prisma_migrations ORDER BY started_at ASC;'
    );
    console.log(`Dev Applied Migrations Count: ${devMigrations.length}`);
    devMigrations.forEach((m, i) => console.log(`  ${i + 1}. ${m.migration_name}`));

    const devPaymentCols: any[] = await devPrisma.$queryRawUnsafe(`
      SELECT column_name, data_type, is_nullable 
      FROM information_schema.columns 
      WHERE table_name = 'Payment' AND column_name = 'idempotencyKey';
    `);
    const devPaymentIndexes: any[] = await devPrisma.$queryRawUnsafe(`
      SELECT indexname, indexdef 
      FROM pg_indexes 
      WHERE tablename = 'Payment' AND indexname = 'Payment_idempotencyKey_key';
    `);
    console.log('Dev Payment.idempotencyKey column exists:', devPaymentCols.length > 0, devPaymentCols);
    console.log('Dev Payment_idempotencyKey_key index exists:', devPaymentIndexes.length > 0);

    const devCounts = {
      Gym: await devPrisma.gym.count(),
      Member: await devPrisma.member.count(),
      Payment: await devPrisma.payment.count(),
      MembershipCycle: await devPrisma.membershipCycle.count(),
      User: await devPrisma.user.count(),
      Message: await devPrisma.message.count(),
      ReminderConfig: await devPrisma.reminderConfig.count(),
      AuditLog: await devPrisma.auditLog.count(),
      MembershipPlan: await devPrisma.membershipPlan.count(),
      ReminderDispatch: await devPrisma.reminderDispatch.count()
    };
    console.log('Dev Record Counts:', devCounts);

    // -----------------------------------------------------------------
    // 2. PRODUCTION DATABASE VERIFICATION (STRICTLY READ-ONLY)
    // -----------------------------------------------------------------
    console.log('\n--- 2. Production Database Check (ep-flat-dawn-b3ds97mz) ---');
    const prodMigrations: any[] = await prodPrisma.$queryRawUnsafe(
      'SELECT migration_name, finished_at FROM _prisma_migrations ORDER BY started_at ASC;'
    );
    console.log(`Prod Applied Migrations Count: ${prodMigrations.length}`);
    prodMigrations.forEach((m, i) => console.log(`  ${i + 1}. ${m.migration_name}`));

    const prodPaymentCols: any[] = await prodPrisma.$queryRawUnsafe(`
      SELECT column_name, data_type, is_nullable 
      FROM information_schema.columns 
      WHERE table_name = 'Payment' AND column_name = 'idempotencyKey';
    `);
    const prodPaymentIndexes: any[] = await prodPrisma.$queryRawUnsafe(`
      SELECT indexname, indexdef 
      FROM pg_indexes 
      WHERE tablename = 'Payment' AND indexname = 'Payment_idempotencyKey_key';
    `);
    console.log('Prod Payment.idempotencyKey column exists:', prodPaymentCols.length > 0, prodPaymentCols);
    console.log('Prod Payment_idempotencyKey_key index exists:', prodPaymentIndexes.length > 0);

    const prodCounts = {
      Gym: await prodPrisma.gym.count(),
      Member: await prodPrisma.member.count(),
      Payment: await prodPrisma.payment.count(),
      MembershipCycle: await prodPrisma.membershipCycle.count(),
      User: await prodPrisma.user.count(),
      Message: await prodPrisma.message.count(),
      ReminderConfig: await prodPrisma.reminderConfig.count(),
      AuditLog: await prodPrisma.auditLog.count(),
      MembershipPlan: await prodPrisma.membershipPlan.count(),
      ReminderDispatch: await prodPrisma.reminderDispatch.count()
    };
    console.log('Prod Record Counts:', prodCounts);

    const prodHistoricalNullKeys = await prodPrisma.payment.count({
      where: { idempotencyKey: null }
    });
    console.log(`Prod Historical Payments with NULL idempotencyKey: ${prodHistoricalNullKeys} / ${prodCounts.Payment}`);

    console.log('\n✓ READ-ONLY VERIFICATION COMPLETE FOR BOTH DATABASES.');
  } finally {
    await devPrisma.$disconnect();
    await prodPrisma.$disconnect();
  }
}

checkDatabases().catch((err) => {
  console.error('Database verification failed:', err);
  process.exit(1);
});
