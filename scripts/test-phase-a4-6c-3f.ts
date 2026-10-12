import { PrismaClient } from '@prisma/client';
import dotenv from 'dotenv';
import jwt from 'jsonwebtoken';
import { randomUUID } from 'crypto';
import { assertSafeForTestMutations } from './test-safety-guard';

dotenv.config({ override: true });

const prisma = new PrismaClient();

async function runTestSuite() {
  assertSafeForTestMutations('Phase A4.6C-3F tests');
  console.log('=== STARTING PHASE A4.6C-3F PERSISTENT RENEWAL IDEMPOTENCY TEST SUITE ===');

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
  console.log('Baseline Database Counts before test:', baselineCounts);

  const testGym = await prisma.gym.findUnique({
    where: { slug: 'iron-paradise' }
  });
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

  const baseUrl = 'http://localhost:3000';
  const getAuthHeaders = (idempotencyKey?: string) => {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Cookie: `auth_token=${authToken}`
    };
    if (idempotencyKey) {
      headers['X-Idempotency-Key'] = idempotencyKey;
    }
    return headers;
  };

  const syntheticMemberIds: string[] = [];
  const syntheticRenewalKeys: string[] = [];

  try {
    // -------------------------------------------------------------
    // Test 1: Full Payment Renewal + Identical Retry (Replayed 200)
    // -------------------------------------------------------------
    console.log('\n--- Test 1: Full Payment Renewal + Identical Retry ---');
    const member1 = await prisma.member.create({
      data: {
        gymId,
        name: 'Synthetic Idemp Full Pay',
        phone: '9896000111',
        photo_url: 'https://i.pravatar.cc/150',
        plan: 'Monthly',
        status: 'Active',
        start_date: '2026-08-01',
        expiry_date: '2026-09-01',
        pending_dues: 0,
        due_date: null
      }
    });
    syntheticMemberIds.push(member1.id);

    const key1 = randomUUID();
    syntheticRenewalKeys.push(key1);

    const payload1 = {
      plan: 'Monthly',
      membership_fee: 1200,
      dues_enabled: false,
      renewal_date: '2026-09-28',
      payment_mode: 'UPI',
      original_expiry_date: '2026-09-01',
      original_pending_dues: 0
    };

    // First request
    const res1A = await fetch(`${baseUrl}/api/members/${member1.id}/renew`, {
      method: 'POST',
      headers: getAuthHeaders(key1),
      body: JSON.stringify(payload1)
    });
    const body1A = await res1A.json();
    if (res1A.status !== 200) {
      throw new Error(`Test 1A failed with status ${res1A.status}: ${JSON.stringify(body1A)}`);
    }
    if (body1A.renewal.amountPaid !== 1200 || body1A.renewal.newExpiryDate !== '2026-10-28') {
      throw new Error(`Unexpected renewal values in 1A: ${JSON.stringify(body1A)}`);
    }

    // Verify DB state after 1A
    const reqRecord1 = await prisma.renewalRequest.findUnique({ where: { idempotencyKey: key1 } });
    if (!reqRecord1) throw new Error('RenewalRequest not found in database for key1');
    if (reqRecord1.responseStatus !== 200) throw new Error('reqRecord1.responseStatus !== 200');

    // Second request: IDENTICAL retry with SAME key
    const res1B = await fetch(`${baseUrl}/api/members/${member1.id}/renew`, {
      method: 'POST',
      headers: getAuthHeaders(key1),
      body: JSON.stringify(payload1)
    });
    const body1B = await res1B.json();
    if (res1B.status !== 200) {
      throw new Error(`Test 1B identical retry failed with status ${res1B.status}: ${JSON.stringify(body1B)}`);
    }
    if (!body1B.idempotency_replayed) {
      throw new Error('Expected idempotency_replayed: true on retry');
    }
    if (body1B.renewal.cycleId !== body1A.renewal.cycleId) {
      throw new Error('Cycle ID mismatch between original and replayed response');
    }

    // Verify DB still has strictly 1 cycle and 1 payment
    const cycles1 = await prisma.membershipCycle.findMany({ where: { memberId: member1.id } });
    const payments1 = await prisma.payment.findMany({ where: { memberId: member1.id } });
    if (cycles1.length !== 1) throw new Error(`Expected 1 cycle, found ${cycles1.length}`);
    if (payments1.length !== 1) throw new Error(`Expected 1 payment, found ${payments1.length}`);
    console.log('✓ Test 1 Passed: Full payment renewed successfully and identical retry returned cached receipt with 0 duplicate records.');

    // -------------------------------------------------------------
    // Test 2: Partial Payment Renewal + Zero Dues Check
    // -------------------------------------------------------------
    console.log('\n--- Test 2: Partial Payment Renewal ---');
    const member2 = await prisma.member.create({
      data: {
        gymId,
        name: 'Synthetic Idemp Partial Pay',
        phone: '9896000222',
        photo_url: 'https://i.pravatar.cc/150',
        plan: 'Monthly',
        status: 'Active',
        start_date: '2026-08-01',
        expiry_date: '2026-09-01',
        pending_dues: 0,
        due_date: null
      }
    });
    syntheticMemberIds.push(member2.id);

    const key2 = randomUUID();
    syntheticRenewalKeys.push(key2);

    const payload2 = {
      plan: 'Monthly',
      membership_fee: 1000,
      dues_enabled: true,
      amount_paid: 400,
      due_date: '2026-10-15',
      renewal_date: '2026-09-28',
      payment_mode: 'Cash',
      original_expiry_date: '2026-09-01',
      original_pending_dues: 0
    };

    const res2A = await fetch(`${baseUrl}/api/members/${member2.id}/renew`, {
      method: 'POST',
      headers: getAuthHeaders(key2),
      body: JSON.stringify(payload2)
    });
    const body2A = await res2A.json();
    if (res2A.status !== 200) {
      throw new Error(`Test 2A failed with status ${res2A.status}: ${JSON.stringify(body2A)}`);
    }
    if (body2A.renewal.amountPaid !== 400 || body2A.renewal.pendingDues !== 600) {
      throw new Error(`Unexpected amounts in 2A: ${JSON.stringify(body2A)}`);
    }

    // Retry with same key
    const res2B = await fetch(`${baseUrl}/api/members/${member2.id}/renew`, {
      method: 'POST',
      headers: getAuthHeaders(key2),
      body: JSON.stringify(payload2)
    });
    const body2B = await res2B.json();
    if (res2B.status !== 200 || !body2B.idempotency_replayed) {
      throw new Error(`Test 2B retry failed: ${JSON.stringify(body2B)}`);
    }

    const cycles2 = await prisma.membershipCycle.findMany({ where: { memberId: member2.id } });
    const payments2 = await prisma.payment.findMany({ where: { memberId: member2.id } });
    if (cycles2.length !== 1 || payments2.length !== 1) {
      throw new Error(`Expected 1 cycle & 1 payment, found ${cycles2.length} & ${payments2.length}`);
    }
    console.log('✓ Test 2 Passed: Partial payment renewal recorded and replayed safely.');

    // -------------------------------------------------------------
    // Test 3: Zero-Payment Renewal (Full Dues Deferred)
    // -------------------------------------------------------------
    console.log('\n--- Test 3: Zero-Payment Renewal (Dues Deferred) ---');
    const member3 = await prisma.member.create({
      data: {
        gymId,
        name: 'Synthetic Idemp Zero Pay',
        phone: '9896000333',
        photo_url: 'https://i.pravatar.cc/150',
        plan: 'Monthly',
        status: 'Active',
        start_date: '2026-08-01',
        expiry_date: '2026-09-01',
        pending_dues: 0,
        due_date: null
      }
    });
    syntheticMemberIds.push(member3.id);

    const key3 = randomUUID();
    syntheticRenewalKeys.push(key3);

    const payload3 = {
      plan: 'Monthly',
      membership_fee: 1000,
      dues_enabled: true,
      amount_paid: 0, // ZERO PAYMENT
      due_date: '2026-10-15',
      renewal_date: '2026-09-28',
      payment_mode: 'Cash',
      original_expiry_date: '2026-09-01',
      original_pending_dues: 0
    };

    const res3A = await fetch(`${baseUrl}/api/members/${member3.id}/renew`, {
      method: 'POST',
      headers: getAuthHeaders(key3),
      body: JSON.stringify(payload3)
    });
    const body3A = await res3A.json();
    if (res3A.status !== 200) {
      throw new Error(`Test 3A failed with status ${res3A.status}: ${JSON.stringify(body3A)}`);
    }
    if (body3A.renewal.amountPaid !== 0 || body3A.renewal.pendingDues !== 1000) {
      throw new Error(`Unexpected amounts in 3A: ${JSON.stringify(body3A)}`);
    }

    // Verify in DB that paymentId is null and 0 payments exist
    const reqRecord3 = await prisma.renewalRequest.findUnique({ where: { idempotencyKey: key3 } });
    if (!reqRecord3 || reqRecord3.paymentId !== null) {
      throw new Error(`Expected reqRecord3.paymentId === null, got ${reqRecord3?.paymentId}`);
    }
    const payments3 = await prisma.payment.findMany({ where: { memberId: member3.id } });
    if (payments3.length !== 0) {
      throw new Error(`Expected 0 payments for zero-payment renewal, found ${payments3.length}`);
    }

    // Retry identical request
    const res3B = await fetch(`${baseUrl}/api/members/${member3.id}/renew`, {
      method: 'POST',
      headers: getAuthHeaders(key3),
      body: JSON.stringify(payload3)
    });
    const body3B = await res3B.json();
    if (res3B.status !== 200 || !body3B.idempotency_replayed) {
      throw new Error(`Test 3B retry failed: ${JSON.stringify(body3B)}`);
    }

    console.log('✓ Test 3 Passed: Zero-payment renewal successfully created RenewalRequest with paymentId=null and safely replayed.');

    // -------------------------------------------------------------
    // Test 4: Same Key with Changed Payload (HTTP 409 Conflict)
    // -------------------------------------------------------------
    console.log('\n--- Test 4: Key Reuse with Conflicting Payload (HTTP 409) ---');
    const conflictingPayload = {
      ...payload1,
      membership_fee: 2000 // CHANGED FEE
    };

    const res4 = await fetch(`${baseUrl}/api/members/${member1.id}/renew`, {
      method: 'POST',
      headers: getAuthHeaders(key1), // REUSING KEY 1
      body: JSON.stringify(conflictingPayload)
    });
    const body4 = await res4.json();
    if (res4.status !== 409) {
      throw new Error(`Expected 409 Conflict on payload mismatch, got ${res4.status}: ${JSON.stringify(body4)}`);
    }
    if (!body4.error.includes('Idempotency key already used for a different renewal request')) {
      throw new Error(`Unexpected error message: ${body4.error}`);
    }
    console.log('✓ Test 4 Passed: Reusing key with different fee rejected with HTTP 409 Conflict.');

    // -------------------------------------------------------------
    // Test 5: Missing or Invalid X-Idempotency-Key (HTTP 400)
    // -------------------------------------------------------------
    console.log('\n--- Test 5: Missing or Non-UUIDv4 Key Rejected (HTTP 400) ---');
    // Missing key
    const res5A = await fetch(`${baseUrl}/api/members/${member1.id}/renew`, {
      method: 'POST',
      headers: getAuthHeaders(), // NO KEY
      body: JSON.stringify(payload1)
    });
    if (res5A.status !== 400) throw new Error(`Expected 400 for missing key, got ${res5A.status}`);

    // Invalid string key (not a UUIDv4)
    const res5B = await fetch(`${baseUrl}/api/members/${member1.id}/renew`, {
      method: 'POST',
      headers: getAuthHeaders('not-a-valid-uuid-1234'),
      body: JSON.stringify(payload1)
    });
    if (res5B.status !== 400) throw new Error(`Expected 400 for non-UUIDv4 key, got ${res5B.status}`);
    console.log('✓ Test 5 Passed: Missing and non-UUIDv4 keys rejected with HTTP 400 Bad Request.');

    // -------------------------------------------------------------
    // Test 6: Missing original_expiry_date Precondition (HTTP 400)
    // -------------------------------------------------------------
    console.log('\n--- Test 6: Missing original_expiry_date Precondition Rejected (HTTP 400) ---');
    const key6 = randomUUID();
    const payloadNoPrecondition = {
      plan: 'Monthly',
      membership_fee: 1000,
      dues_enabled: false,
      renewal_date: '2026-09-28',
      payment_mode: 'UPI'
      // No original_expiry_date
    };
    const res6 = await fetch(`${baseUrl}/api/members/${member1.id}/renew`, {
      method: 'POST',
      headers: getAuthHeaders(key6),
      body: JSON.stringify(payloadNoPrecondition)
    });
    if (res6.status !== 400) throw new Error(`Expected 400 for missing precondition, got ${res6.status}`);
    console.log('✓ Test 6 Passed: Missing original_expiry_date precondition rejected with HTTP 400.');

    // -------------------------------------------------------------
    // Test 7: New Key with Stale original_expiry_date (HTTP 409)
    // -------------------------------------------------------------
    console.log('\n--- Test 7: Different Key with Stale Expiry Precondition (HTTP 409) ---');
    // member1 expiry is now '2026-10-28', but caller submits old '2026-09-01' with a BRAND NEW key
    const freshKey7 = randomUUID();
    const res7 = await fetch(`${baseUrl}/api/members/${member1.id}/renew`, {
      method: 'POST',
      headers: getAuthHeaders(freshKey7),
      body: JSON.stringify(payload1) // Has original_expiry_date: '2026-09-01'
    });
    const body7 = await res7.json();
    if (res7.status !== 409) {
      throw new Error(`Expected 409 Conflict for stale precondition, got ${res7.status}`);
    }
    console.log('✓ Test 7 Passed: Different key with stale precondition correctly blocked with HTTP 409.');

    // -------------------------------------------------------------
    // Test 8: Concurrent Requests with Same Key
    // -------------------------------------------------------------
    console.log('\n--- Test 8: Concurrent Requests with Same Key ---');
    const member8 = await prisma.member.create({
      data: {
        gymId,
        name: 'Synthetic Idemp Concurrent',
        phone: '9896000888',
        photo_url: 'https://i.pravatar.cc/150',
        plan: 'Monthly',
        status: 'Active',
        start_date: '2026-08-01',
        expiry_date: '2026-09-01',
        pending_dues: 0,
        due_date: null
      }
    });
    syntheticMemberIds.push(member8.id);

    const key8 = randomUUID();
    syntheticRenewalKeys.push(key8);

    const payload8 = JSON.stringify({
      plan: 'Monthly',
      membership_fee: 1000,
      dues_enabled: false,
      renewal_date: '2026-09-28',
      payment_mode: 'UPI',
      original_expiry_date: '2026-09-01',
      original_pending_dues: 0
    });

    const [concA, concB] = await Promise.all([
      fetch(`${baseUrl}/api/members/${member8.id}/renew`, {
        method: 'POST',
        headers: getAuthHeaders(key8),
        body: payload8
      }),
      fetch(`${baseUrl}/api/members/${member8.id}/renew`, {
        method: 'POST',
        headers: getAuthHeaders(key8),
        body: payload8
      })
    ]);

    const statusA = concA.status;
    const statusB = concB.status;
    console.log(`Concurrent responses: A = ${statusA}, B = ${statusB}`);

    // Both should either be 200 (one original, one replayed) or one 200 and one 409 (serialized in-process)
    if (statusA !== 200 && statusA !== 409) throw new Error(`Unexpected status A: ${statusA}`);
    if (statusB !== 200 && statusB !== 409) throw new Error(`Unexpected status B: ${statusB}`);
    if (statusA !== 200 && statusB !== 200) throw new Error('Neither concurrent request succeeded!');

    // In DB: strictly 1 cycle, 1 payment, 1 renewal request
    const cycles8 = await prisma.membershipCycle.findMany({ where: { memberId: member8.id } });
    const payments8 = await prisma.payment.findMany({ where: { memberId: member8.id } });
    const reqs8 = await prisma.renewalRequest.findMany({ where: { idempotencyKey: key8 } });

    if (cycles8.length !== 1 || payments8.length !== 1 || reqs8.length !== 1) {
      throw new Error(`Invariants failed: cycles=${cycles8.length}, payments=${payments8.length}, reqs=${reqs8.length}`);
    }
    console.log('✓ Test 8 Passed: Concurrent requests safely resolved with strictly 1 cycle, 1 payment, and 1 renewal request.');

    // -------------------------------------------------------------
    // Test 9: Cross-Gym Authorization Protection (HTTP 403)
    // -------------------------------------------------------------
    console.log('\n--- Test 9: Cross-Gym Authorization Protection (HTTP 403) ---');
    // Find or create second gym admin
    const otherGym = await prisma.gym.findFirst({
      where: { id: { not: gymId }, status: 'active' }
    });
    if (otherGym) {
      const otherAdmin = await prisma.user.findFirst({
        where: { gymId: otherGym.id, status: 'active', role: 'admin' }
      });
      if (otherAdmin) {
        const otherToken = jwt.sign(
          { id: otherAdmin.id, role: otherAdmin.role, email: otherAdmin.email },
          sessionSecret,
          { expiresIn: '1h' }
        );

        // Attempt to replay key1 using other gym credentials
        const res9 = await fetch(`${baseUrl}/api/members/${member1.id}/renew`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Cookie: `auth_token=${otherToken}`,
            'X-Idempotency-Key': key1
          },
          body: JSON.stringify(payload1)
        });
        if (res9.status !== 403) {
          throw new Error(`Expected 403 Forbidden for cross-gym key lookup, got ${res9.status}`);
        }
        console.log('✓ Test 9 Passed: Cross-gym key reuse securely blocked with HTTP 403 Forbidden.');
      }
    }

    // -------------------------------------------------------------
    // Test 10: Transaction Rollback on Failure
    // -------------------------------------------------------------
    console.log('\n--- Test 10: Atomic Transaction Rollback on Failure ---');
    const member10 = await prisma.member.create({
      data: {
        gymId,
        name: 'Synthetic Idemp Rollback',
        phone: '9896000999',
        photo_url: 'https://i.pravatar.cc/150',
        plan: 'Monthly',
        status: 'Active',
        start_date: '2026-08-01',
        expiry_date: '2026-09-01',
        pending_dues: 0,
        due_date: null
      }
    });
    syntheticMemberIds.push(member10.id);

    const key10 = randomUUID();
    const res10 = await fetch(`${baseUrl}/api/members/${member10.id}/renew`, {
      method: 'POST',
      headers: getAuthHeaders(key10),
      body: JSON.stringify({
        ...payload1,
        payment_mode: 'Bitcoin' // INVALID
      })
    });
    if (res10.status !== 400) throw new Error(`Expected 400, got ${res10.status}`);

    const reqs10 = await prisma.renewalRequest.findMany({ where: { idempotencyKey: key10 } });
    const cycles10 = await prisma.membershipCycle.findMany({ where: { memberId: member10.id } });
    if (reqs10.length !== 0 || cycles10.length !== 0) {
      throw new Error('Transaction was not completely rolled back!');
    }
    console.log('✓ Test 10 Passed: Atomic transaction rolled back cleanly on error (0 cycles, 0 renewal requests).');

    // -------------------------------------------------------------
    // Test 11: Legacy Member with Pre-existing Dues Blocked
    // -------------------------------------------------------------
    console.log('\n--- Test 11: Legacy Member with Dues Blocked (Manual Review Required) ---');
    const member11 = await prisma.member.create({
      data: {
        gymId,
        name: 'Synthetic Legacy Dues Block',
        phone: '9896000000',
        photo_url: 'https://i.pravatar.cc/150',
        plan: 'Monthly',
        status: 'Active',
        start_date: '2026-08-01',
        expiry_date: '2026-09-01',
        pending_dues: 500, // UNVERIFIED HISTORICAL DUES
        due_date: '2026-09-15'
      }
    });
    syntheticMemberIds.push(member11.id);

    const key11 = randomUUID();
    const res11 = await fetch(`${baseUrl}/api/members/${member11.id}/renew`, {
      method: 'POST',
      headers: getAuthHeaders(key11),
      body: JSON.stringify({
        plan: 'Monthly',
        membership_fee: 1000,
        dues_enabled: false,
        renewal_date: '2026-09-28',
        payment_mode: 'UPI',
        original_expiry_date: '2026-09-01',
        original_pending_dues: 500
      })
    });
    const body11 = await res11.json();
    if (res11.status !== 400 || !body11.error.includes('Manual review required')) {
      throw new Error(`Expected 400 manual review error, got ${res11.status}: ${JSON.stringify(body11)}`);
    }
    console.log('✓ Test 11 Passed: Legacy member with old dues safely quarantined from cycle creation.');

  } finally {
    console.log('\nCleaning up all synthetic test records from development database...');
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
  console.log('=== ALL 11 TEST SUITE SCENARIOS COMPLETED SUCCESSFULLY ===');
}

runTestSuite()
  .catch((e) => {
    console.error('Test execution failed:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
