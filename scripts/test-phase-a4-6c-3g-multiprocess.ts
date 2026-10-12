import { PrismaClient } from '@prisma/client';
import dotenv from 'dotenv';
import jwt from 'jsonwebtoken';
import { randomUUID } from 'crypto';
import { spawn, ChildProcess } from 'child_process';
import path from 'path';
import { assertSafeForTestMutations } from './test-safety-guard';

dotenv.config({ override: true });

const prisma = new PrismaClient();

async function runMultiProcessVerification() {
  assertSafeForTestMutations('Phase A4.6C-3G tests');
  console.log('=== STARTING PHASE A4.6C-3G MULTI-PROCESS RENEWAL RETRY VERIFICATION ===');

  // Verify DB Host
  const rawUrl = process.env.DATABASE_URL || '';
  const host = rawUrl.match(/@([^/?:]+)/)?.[1] || '';
  console.log('Active DB Host:', host);

  if (host.includes('ep-flat-dawn-b3ds97mz')) {
    throw new Error('CRITICAL SAFETY FAILURE: Pointing to production database endpoint!');
  }
  if (!host.includes('ep-dry-boat-b30pk4b2')) {
    throw new Error('CRITICAL SAFETY FAILURE: Not pointing to expected dev database endpoint!');
  }
  console.log('✓ Development endpoint verified safely: ep-dry-boat-b30pk4b2');

  const baselineCounts = {
    Gym: await prisma.gym.count(),
    Member: await prisma.member.count(),
    Payment: await prisma.payment.count(),
    Message: await prisma.message.count(),
    ReminderConfig: await prisma.reminderConfig.count(),
    AuditLog: await prisma.auditLog.count(),
    MembershipPlan: await prisma.membershipPlan.count(),
    User: await prisma.user.count(),
    MembershipCycle: await prisma.membershipCycle.count(),
    ReminderDispatch: await prisma.reminderDispatch.count(),
    RenewalRequest: await prisma.renewalRequest.count()
  };
  console.log('Baseline Database Counts:', baselineCounts);

  const testGym = await prisma.gym.findUnique({ where: { slug: 'iron-paradise' } });
  if (!testGym) throw new Error('Could not find Iron Paradise Gym');
  const gymId = testGym.id;

  const adminUser = await prisma.user.findFirst({
    where: { gymId, status: 'active', role: 'admin' }
  });
  if (!adminUser) throw new Error('Could not find active admin user');

  const sessionSecret = process.env.SESSION_SECRET || 'default-secret-key-change-me';
  const authToken = jwt.sign(
    { id: adminUser.id, role: adminUser.role, email: adminUser.email },
    sessionSecret,
    { expiresIn: '1h' }
  );

  const server1Url = 'http://localhost:3000';
  const server2Port = 3002;
  const server2Url = `http://localhost:${server2Port}`;

  // Start Second Independent Server Process on port 3002
  console.log(`\nLaunching independent Server Process 2 on port ${server2Port}...`);
  const childEnv: Record<string, string | undefined> = { ...process.env, PORT_OVERRIDE: String(server2Port), NODE_ENV: 'production' };
  delete childEnv.DIRECT_URL;
  delete childEnv.SHADOW_DATABASE_URL;

  let server2Process: ChildProcess | null = null;
  server2Process = spawn('node', ['dist/server.cjs'], {
    env: childEnv,
    stdio: 'pipe'
  });

  server2Process.stdout?.on('data', (d) => console.log(`[Server 2 stdout]: ${d.toString().trim()}`));
  server2Process.stderr?.on('data', (d) => console.error(`[Server 2 stderr]: ${d.toString().trim()}`));

  // Wait for Server 2 to be ready
  let server2Ready = false;
  for (let i = 0; i < 40; i++) {
    try {
      const res = await fetch(`${server2Url}/api/gym`).catch(() => null);
      if (res && res.status < 500) {
        server2Ready = true;
        break;
      }
    } catch (_) {}
    await new Promise((r) => setTimeout(r, 250));
  }

  if (!server2Ready) {
    server2Process.kill();
    throw new Error('Failed to start independent Server Process 2 on port 3002');
  }
  console.log('✓ Server Process 2 is online and ready on port 3002.');

  const getHeaders = (idempotencyKey?: string) => {
    const h: Record<string, string> = {
      'Content-Type': 'application/json',
      Cookie: `auth_token=${authToken}`
    };
    if (idempotencyKey) h['X-Idempotency-Key'] = idempotencyKey;
    return h;
  };

  const syntheticMemberIds: string[] = [];
  const syntheticRenewalKeys: string[] = [];

  try {
    // -------------------------------------------------------------
    // Scenario 1: Multi-Process Concurrent Requests with SAME Key
    // Server 1 (port 3000) and Server 2 (port 3002) concurrently
    // -------------------------------------------------------------
    console.log('\n--- Scenario 1: Multi-Process Concurrent Requests (Same Key) ---');
    const memberMP1 = await prisma.member.create({
      data: {
        gymId,
        name: 'Synthetic MP SameKey',
        phone: '9897000111',
        photo_url: 'https://i.pravatar.cc/150',
        plan: 'Monthly',
        status: 'Active',
        start_date: '2026-08-01',
        expiry_date: '2026-09-01',
        pending_dues: 0,
        due_date: null
      }
    });
    syntheticMemberIds.push(memberMP1.id);

    const keyMP1 = randomUUID();
    syntheticRenewalKeys.push(keyMP1);

    const payloadMP1 = JSON.stringify({
      plan: 'Monthly',
      membership_fee: 1500,
      dues_enabled: false,
      renewal_date: '2026-09-28',
      payment_mode: 'Card',
      original_expiry_date: '2026-09-01',
      original_pending_dues: 0
    });

    const [mpResA, mpResB] = await Promise.all([
      fetch(`${server1Url}/api/members/${memberMP1.id}/renew`, {
        method: 'POST',
        headers: getHeaders(keyMP1),
        body: payloadMP1
      }),
      fetch(`${server2Url}/api/members/${memberMP1.id}/renew`, {
        method: 'POST',
        headers: getHeaders(keyMP1),
        body: payloadMP1
      })
    ]);

    const mpBodyA = await mpResA.json();
    const mpBodyB = await mpResB.json();

    console.log(`Server 1 Status: ${mpResA.status}, Server 2 Status: ${mpResB.status}`);

    if (mpResA.status !== 200 || mpResB.status !== 200) {
      throw new Error(`Expected both independent processes to return 200, got ${mpResA.status} and ${mpResB.status}`);
    }

    const replayedFound = mpBodyA.idempotency_replayed || mpBodyB.idempotency_replayed;
    if (!replayedFound) {
      throw new Error('Expected at least one response to have idempotency_replayed: true');
    }

    const cyclesMP1 = await prisma.membershipCycle.findMany({ where: { memberId: memberMP1.id } });
    const paymentsMP1 = await prisma.payment.findMany({ where: { memberId: memberMP1.id } });
    const reqsMP1 = await prisma.renewalRequest.findMany({ where: { idempotencyKey: keyMP1 } });

    console.log(`Cycles in DB: ${cyclesMP1.length}, Payments in DB: ${paymentsMP1.length}, RenewalRequests in DB: ${reqsMP1.length}`);
    if (cyclesMP1.length !== 1 || paymentsMP1.length !== 1 || reqsMP1.length !== 1) {
      throw new Error('Multi-process race created duplicate rows!');
    }
    console.log('✓ Scenario 1 Passed: Multi-process concurrency across 2 independent servers cleanly resolved with 0 duplicates.');

    // -------------------------------------------------------------
    // Scenario 2: Multi-Process Concurrent Requests with DIFFERENT Keys
    // Server 1 (port 3000) and Server 2 (port 3002) with key A and key B
    // -------------------------------------------------------------
    console.log('\n--- Scenario 2: Multi-Process Concurrent Requests (Different Keys) ---');
    const memberMP2 = await prisma.member.create({
      data: {
        gymId,
        name: 'Synthetic MP DiffKeys',
        phone: '9897000222',
        photo_url: 'https://i.pravatar.cc/150',
        plan: 'Monthly',
        status: 'Active',
        start_date: '2026-08-01',
        expiry_date: '2026-09-01',
        pending_dues: 0,
        due_date: null
      }
    });
    syntheticMemberIds.push(memberMP2.id);

    const keyMP2A = randomUUID();
    const keyMP2B = randomUUID();
    syntheticRenewalKeys.push(keyMP2A, keyMP2B);

    const payloadMP2 = JSON.stringify({
      plan: 'Monthly',
      membership_fee: 1000,
      dues_enabled: false,
      renewal_date: '2026-09-28',
      payment_mode: 'UPI',
      original_expiry_date: '2026-09-01',
      original_pending_dues: 0
    });

    const [diffResA, diffResB] = await Promise.all([
      fetch(`${server1Url}/api/members/${memberMP2.id}/renew`, {
        method: 'POST',
        headers: getHeaders(keyMP2A),
        body: payloadMP2
      }),
      fetch(`${server2Url}/api/members/${memberMP2.id}/renew`, {
        method: 'POST',
        headers: getHeaders(keyMP2B),
        body: payloadMP2
      })
    ]);

    console.log(`Server 1 (Key A) Status: ${diffResA.status}, Server 2 (Key B) Status: ${diffResB.status}`);

    const statuses = [diffResA.status, diffResB.status].sort();
    if (statuses[0] !== 200 || statuses[1] !== 409) {
      throw new Error(`Expected exactly one 200 and one 409, got ${statuses[0]} and ${statuses[1]}`);
    }

    const cyclesMP2 = await prisma.membershipCycle.findMany({ where: { memberId: memberMP2.id } });
    const paymentsMP2 = await prisma.payment.findMany({ where: { memberId: memberMP2.id } });
    if (cyclesMP2.length !== 1 || paymentsMP2.length !== 1) {
      throw new Error(`Expected strictly 1 cycle & 1 payment, found ${cyclesMP2.length} & ${paymentsMP2.length}`);
    }
    console.log('✓ Scenario 2 Passed: Competing requests with different keys resulted in exactly 1 winner (200) and 1 conflict (409) with 0 duplicate cycles.');

    // -------------------------------------------------------------
    // Scenario 3: Cross-Server Replay After Server Restart (Persistence Test)
    // Create renewal on Server 1, replay it against Server 2
    // -------------------------------------------------------------
    console.log('\n--- Scenario 3: Cross-Server Replay Across Independent Processes ---');
    const memberMP3 = await prisma.member.create({
      data: {
        gymId,
        name: 'Synthetic Cross-Process Replay',
        phone: '9897000333',
        photo_url: 'https://i.pravatar.cc/150',
        plan: 'Monthly',
        status: 'Active',
        start_date: '2026-08-01',
        expiry_date: '2026-09-01',
        pending_dues: 0,
        due_date: null
      }
    });
    syntheticMemberIds.push(memberMP3.id);

    const keyMP3 = randomUUID();
    syntheticRenewalKeys.push(keyMP3);

    const payloadMP3 = {
      plan: 'Monthly',
      membership_fee: 1000,
      dues_enabled: true,
      amount_paid: 0, // Zero payment
      due_date: '2026-10-15',
      renewal_date: '2026-09-28',
      payment_mode: 'Cash',
      original_expiry_date: '2026-09-01',
      original_pending_dues: 0
    };

    // Execute on Server 1
    const res3Server1 = await fetch(`${server1Url}/api/members/${memberMP3.id}/renew`, {
      method: 'POST',
      headers: getHeaders(keyMP3),
      body: JSON.stringify(payloadMP3)
    });
    const body3Server1 = await res3Server1.json();
    if (res3Server1.status !== 200) throw new Error(`Server 1 failed with ${res3Server1.status}`);

    // Replay on Server 2 (which has no memory of Server 1's memory map)
    const res3Server2 = await fetch(`${server2Url}/api/members/${memberMP3.id}/renew`, {
      method: 'POST',
      headers: getHeaders(keyMP3),
      body: JSON.stringify(payloadMP3)
    });
    const body3Server2 = await res3Server2.json();
    if (res3Server2.status !== 200 || !body3Server2.idempotency_replayed) {
      throw new Error(`Server 2 replay failed: status=${res3Server2.status}, body=${JSON.stringify(body3Server2)}`);
    }

    if (body3Server1.renewal.cycleId !== body3Server2.renewal.cycleId) {
      throw new Error('Cycle ID mismatch between Server 1 and Server 2');
    }
    console.log('✓ Scenario 3 Passed: Renewal created on Server 1 perfectly replayed on independent Server 2 with 0 memory sharing.');

  } finally {
    console.log('\nShutting down Server Process 2...');
    if (server2Process) {
      server2Process.kill();
    }

    console.log('Cleaning up all synthetic test records from development database...');
    if (syntheticRenewalKeys.length > 0) {
      await prisma.renewalRequest.deleteMany({
        where: { idempotencyKey: { in: syntheticRenewalKeys } }
      });
    }
    if (syntheticMemberIds.length > 0) {
      await prisma.payment.deleteMany({
        where: { memberId: { in: syntheticMemberIds } }
      });
      await prisma.membershipCycle.deleteMany({
        where: { memberId: { in: syntheticMemberIds } }
      });
      await prisma.member.deleteMany({
        where: { id: { in: syntheticMemberIds } }
      });
    }
    console.log('✓ Cleanup complete.');
  }

  // Final Invariant Check
  console.log('\n--- Final Database Invariant & Row Count Check ---');
  const postTestCounts = {
    Gym: await prisma.gym.count(),
    Member: await prisma.member.count(),
    Payment: await prisma.payment.count(),
    Message: await prisma.message.count(),
    ReminderConfig: await prisma.reminderConfig.count(),
    AuditLog: await prisma.auditLog.count(),
    MembershipPlan: await prisma.membershipPlan.count(),
    User: await prisma.user.count(),
    MembershipCycle: await prisma.membershipCycle.count(),
    ReminderDispatch: await prisma.reminderDispatch.count(),
    RenewalRequest: await prisma.renewalRequest.count()
  };
  console.log('Post-test Database Counts:', postTestCounts);

  for (const [table, count] of Object.entries(baselineCounts)) {
    if (postTestCounts[table as keyof typeof postTestCounts] !== count) {
      throw new Error(`CRITICAL INVARIANT BREACH: Table ${table} leaked synthetic rows! Expected ${count}, got ${postTestCounts[table as keyof typeof postTestCounts]}`);
    }
  }
  console.log('✓ All 11 database table counts are 100.00% identical to baseline. Zero synthetic records leaked.');
  console.log('=== MULTI-PROCESS VERIFICATION COMPLETED SUCCESSFULLY ===');
}

runMultiProcessVerification()
  .catch((e) => {
    console.error('Multi-process verification failed:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
