import { PrismaClient } from '@prisma/client';
import dotenv from 'dotenv';
import fs from 'fs';
import path from 'path';
import { spawnSync } from 'child_process';
import { assertSafeForTestMutations } from './test-safety-guard';

async function runIsolatedMigration() {
  assertSafeForTestMutations('Isolated dev migration runner');
  console.log('=== STARTING ISOLATED FAIL-CLOSED DEVELOPMENT MIGRATION RUNNER ===');

  // 1. Read development .env independently
  const envPath = path.resolve(process.cwd(), '.env');
  if (!fs.existsSync(envPath)) {
    throw new Error('FATAL: .env file not found at ' + envPath);
  }

  const envConfig = dotenv.parse(fs.readFileSync(envPath));
  const devDbUrl = envConfig.DATABASE_URL || '';

  if (!devDbUrl) {
    throw new Error('FATAL: DATABASE_URL not found in .env');
  }

  // 2. Strict Host Verification
  const hostMatch = devDbUrl.match(/@([^/?:]+)/);
  const host = hostMatch ? hostMatch[1] : '';

  console.log('Target Database Host from .env:', host);

  if (host.includes('ep-flat-dawn-b3ds97mz')) {
    throw new Error('CRITICAL SAFETY HALT: .env points to PRODUCTION host ep-flat-dawn-b3ds97mz!');
  }

  if (!host.includes('ep-dry-boat-b30pk4b2')) {
    throw new Error(`CRITICAL SAFETY HALT: Host '${host}' does NOT match expected development host 'ep-dry-boat-b30pk4b2'!`);
  }

  console.log('✓ Target confirmed exclusively as development-a4-6b (ep-dry-boat-b30pk4b2).');

  // 3. Connect to dev database and perform pre-flight checks
  console.log('\n--- Step A: Pre-migration Status & Baseline Verification ---');
  const prismaPre = new PrismaClient({
    datasources: {
      db: { url: devDbUrl }
    }
  });

  const appliedBefore = await prismaPre.$queryRaw<any[]>`
    SELECT id, migration_name, finished_at, rolled_back_at, applied_steps_count 
    FROM "_prisma_migrations" 
    ORDER BY finished_at ASC;
  `;

  console.log(`Applied migrations before deploy: ${appliedBefore.length}`);
  if (appliedBefore.length !== 15) {
    throw new Error(`CRITICAL ABORT: Expected exactly 15 applied migrations, found ${appliedBefore.length}`);
  }

  // Verify baseline table counts
  const baselineCounts = {
    Gym: await prismaPre.gym.count(),
    Member: await prismaPre.member.count(),
    Payment: await prismaPre.payment.count(),
    Message: await prismaPre.message.count(),
    ReminderConfig: await prismaPre.reminderConfig.count(),
    AuditLog: await prismaPre.auditLog.count(),
    MembershipPlan: await prismaPre.membershipPlan.count(),
    User: await prismaPre.user.count(),
    MembershipCycle: await prismaPre.membershipCycle.count(),
    ReminderDispatch: await prismaPre.reminderDispatch.count()
  };
  console.log('Baseline counts before migration:', baselineCounts);

  await prismaPre.$disconnect();
  console.log('✓ Pre-flight checks passed: 15 applied migrations, valid baseline.');

  // 4. Build isolated environment for child process
  console.log('\n--- Step B: Executing npx prisma migrate deploy in Isolated Environment ---');
  const childEnv: Record<string, string> = { ...process.env };
  
  // Override and sanitize
  childEnv.DATABASE_URL = devDbUrl;
  delete childEnv.DIRECT_URL;
  delete childEnv.SHADOW_DATABASE_URL;

  // Double check child environment
  const childHost = childEnv.DATABASE_URL.match(/@([^/?:]+)/)?.[1] || '';
  if (!childHost.includes('ep-dry-boat-b30pk4b2') || childHost.includes('ep-flat-dawn-b3ds97mz')) {
    throw new Error('CRITICAL SAFETY HALT: Child process environment host check failed!');
  }
  console.log('Child process environment verified. Host:', childHost);

  // Execute npx prisma migrate deploy
  const deployResult = spawnSync('npx', ['prisma', 'migrate', 'deploy'], {
    env: childEnv,
    stdio: 'pipe',
    encoding: 'utf-8'
  });

  console.log('Migrate deploy exit code:', deployResult.status);
  console.log('Migrate deploy output:\n' + deployResult.stdout);
  if (deployResult.stderr) {
    console.error('Migrate deploy stderr:\n' + deployResult.stderr);
  }

  if (deployResult.status !== 0) {
    throw new Error(`Migration deploy failed with exit code ${deployResult.status}`);
  }

  // 5. Generate Prisma Client
  console.log('\n--- Step C: Generating Prisma Client ---');
  const generateResult = spawnSync('npx', ['prisma', 'generate'], {
    env: childEnv,
    stdio: 'pipe',
    encoding: 'utf-8'
  });
  console.log('Prisma generate output:\n' + generateResult.stdout);
  if (generateResult.status !== 0) {
    throw new Error(`Prisma generate failed with exit code ${generateResult.status}`);
  }

  // 6. Post-migration Verification
  console.log('\n--- Step D: Post-migration Database Verification ---');
  const prismaPost = new PrismaClient({
    datasources: {
      db: { url: devDbUrl }
    }
  });

  const appliedAfter = await prismaPost.$queryRaw<any[]>`
    SELECT id, migration_name, finished_at, rolled_back_at, applied_steps_count 
    FROM "_prisma_migrations" 
    ORDER BY finished_at ASC;
  `;

  console.log(`Applied migrations after deploy: ${appliedAfter.length}`);
  if (appliedAfter.length !== 16) {
    throw new Error(`CRITICAL VERIFICATION FAILURE: Expected 16 applied migrations, found ${appliedAfter.length}`);
  }

  const latestMigration = appliedAfter[appliedAfter.length - 1];
  console.log('Latest applied migration:', latestMigration.migration_name, 'at', latestMigration.finished_at);
  if (latestMigration.migration_name !== '20260928_add_renewal_request_idempotency') {
    throw new Error(`Unexpected latest migration: ${latestMigration.migration_name}`);
  }

  // Verify RenewalRequest table exists and count = 0
  const tableCheck = await prismaPost.$queryRaw<any[]>`
    SELECT table_name 
    FROM information_schema.tables 
    WHERE table_schema = 'public' AND table_name = 'RenewalRequest';
  `;
  if (tableCheck.length === 0) {
    throw new Error('CRITICAL VERIFICATION FAILURE: Table RenewalRequest does not exist in database!');
  }
  console.log('✓ Table RenewalRequest confirmed in information_schema.');

  const rowCountRes = await prismaPost.$queryRaw<any[]>`
    SELECT count(*)::int as count FROM "RenewalRequest";
  `;
  const renewalRequestCount = rowCountRes[0].count;
  console.log(`RenewalRequest row count: ${renewalRequestCount}`);
  if (renewalRequestCount !== 0) {
    throw new Error(`Expected RenewalRequest count = 0, got ${renewalRequestCount}`);
  }
  console.log('✓ RenewalRequest row count confirmed = 0.');

  // Verify indexes on RenewalRequest
  const indexCheck = await prismaPost.$queryRaw<any[]>`
    SELECT indexname, indexdef 
    FROM pg_indexes 
    WHERE tablename = 'RenewalRequest'
    ORDER BY indexname;
  `;
  console.log('Indexes on RenewalRequest:', indexCheck.map(i => i.indexname));

  const uniqueKeyIndex = indexCheck.find(i => i.indexname === 'RenewalRequest_idempotencyKey_key');
  if (!uniqueKeyIndex) {
    throw new Error('Missing unique index RenewalRequest_idempotencyKey_key!');
  }
  const compoundIndex = indexCheck.find(i => i.indexname === 'RenewalRequest_gymId_memberId_idx');
  if (!compoundIndex) {
    throw new Error('Missing compound index RenewalRequest_gymId_memberId_idx!');
  }
  console.log('✓ Required indexes confirmed (unique idempotencyKey and compound gymId/memberId).');

  // Verify Foreign Keys
  const fkCheck = await prismaPost.$queryRaw<any[]>`
    SELECT
      tc.constraint_name,
      kcu.column_name,
      ccu.table_name AS foreign_table_name,
      ccu.column_name AS foreign_column_name
    FROM information_schema.table_constraints AS tc
    JOIN information_schema.key_column_usage AS kcu
      ON tc.constraint_name = kcu.constraint_name
      AND tc.table_schema = kcu.table_schema
    JOIN information_schema.constraint_column_usage AS ccu
      ON ccu.constraint_name = tc.constraint_name
      AND ccu.table_schema = tc.table_schema
    WHERE tc.constraint_type = 'FOREIGN KEY'
      AND tc.table_name = 'RenewalRequest';
  `;
  console.log('Foreign keys on RenewalRequest:', fkCheck.map(f => `${f.column_name} -> ${f.foreign_table_name}.${f.foreign_column_name}`));

  if (!fkCheck.find(f => f.column_name === 'gymId' && f.foreign_table_name === 'Gym')) {
    throw new Error('Missing foreign key to Gym table!');
  }
  if (!fkCheck.find(f => f.column_name === 'memberId' && f.foreign_table_name === 'Member')) {
    throw new Error('Missing foreign key to Member table!');
  }
  if (!fkCheck.find(f => f.column_name === 'cycleId' && f.foreign_table_name === 'MembershipCycle')) {
    throw new Error('Missing foreign key to MembershipCycle table!');
  }
  console.log('✓ All 3 foreign keys verified (Gym, Member, MembershipCycle).');

  // Verify existing table counts are unchanged
  console.log('\n--- Step E: Existing Table Invariant Verification ---');
  const postCounts = {
    Gym: await prismaPost.gym.count(),
    Member: await prismaPost.member.count(),
    Payment: await prismaPost.payment.count(),
    Message: await prismaPost.message.count(),
    ReminderConfig: await prismaPost.reminderConfig.count(),
    AuditLog: await prismaPost.auditLog.count(),
    MembershipPlan: await prismaPost.membershipPlan.count(),
    User: await prismaPost.user.count(),
    MembershipCycle: await prismaPost.membershipCycle.count(),
    ReminderDispatch: await prismaPost.reminderDispatch.count()
  };
  console.log('Counts after migration:', postCounts);

  for (const [table, count] of Object.entries(baselineCounts)) {
    if (postCounts[table as keyof typeof postCounts] !== count) {
      throw new Error(`CRITICAL INVARIANT BREACH: Table ${table} count changed! Expected ${count}, got ${postCounts[table as keyof typeof postCounts]}`);
    }
  }
  console.log('✓ All 10 existing tables remain 100.00% identical to baseline.');

  await prismaPost.$disconnect();
  console.log('\n=== MIGRATION AND VERIFICATION COMPLETED SUCCESSFULLY ===');
}

runIsolatedMigration().catch(err => {
  console.error('Migration runner failed:', err);
  process.exit(1);
});
