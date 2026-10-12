import { PrismaClient } from '@prisma/client';
import dotenv from 'dotenv';
import jwt from 'jsonwebtoken';
import { randomUUID } from 'crypto';
import { assertSafeForTestMutations } from './test-safety-guard';

dotenv.config({ override: true });

const prisma = new PrismaClient();

async function runHttpVerificationSuite() {
  assertSafeForTestMutations('Phase A4.6B-8D tests');
  console.log('=== STARTING PHASE A4.6B-8D REAL HTTP PAYMENT ENDPOINT VERIFICATION SUITE ===');

  // Verify DB Endpoint Safety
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
    ReminderDispatch: await prisma.reminderDispatch.count()
  };
  console.log('Baseline Counts before tests:', baselineCounts);

  const testGym = await prisma.gym.findUnique({
    where: { slug: 'iron-paradise' }
  });
  if (!testGym) throw new Error('Could not find Iron Paradise Gym');
  const gymId = testGym.id;

  const testUser = await prisma.user.findFirst({
    where: { gymId, status: 'active', role: 'admin' }
  });
  if (!testUser) throw new Error('Could not find active admin user');

  const sessionSecret = process.env.SESSION_SECRET || 'default-secret-key-change-me';
  const authToken = jwt.sign(
    { id: testUser.id, role: testUser.role, email: testUser.email },
    sessionSecret,
    { expiresIn: '1h' }
  );

  const baseUrl = 'http://localhost:3000';
  const authHeaders = {
    'Content-Type': 'application/json',
    Cookie: `auth_token=${authToken}`
  };

  // Create isolated synthetic test member and cycle
  console.log('\nSetting up isolated synthetic member and cycle for real HTTP tests...');
  const syntheticMember = await prisma.member.create({
    data: {
      name: 'Synthetic RealHTTP Tester',
      phone: '9894000888',
      photo_url: 'https://i.pravatar.cc/150',
      plan: 'Monthly',
      status: 'Active',
      start_date: '2026-08-01',
      expiry_date: '2026-09-01',
      pending_dues: 1000,
      due_date: '2026-08-15',
      gymId,
      whatsappConsentStatus: 'UNVERIFIED'
    }
  });

  const syntheticCycle = await prisma.membershipCycle.create({
    data: {
      gymId,
      memberId: syntheticMember.id,
      cycleNumber: 1,
      planName: 'Monthly',
      planDurationMonths: 1,
      planPrice: 1000,
      startDate: '2026-08-01',
      expiryDate: '2026-09-01',
      amountPaid: 0,
      balanceDue: 1000,
      status: 'EXPIRED',
      reconciliationStatus: 'VERIFIED',
      isLegacy: false
    }
  });

  try {
    // -------------------------------------------------------------
    // Test 1: Real HTTP call without X-Idempotency-Key returns HTTP 400
    // -------------------------------------------------------------
    console.log('\n--- Test 1: Missing X-Idempotency-Key HTTP header returns HTTP 400 ---');
    const resMissing = await fetch(`${baseUrl}/api/payments`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        amount: 200,
        mode: 'Cash',
        date: '2026-09-27',
        status: 'Completed',
        member_id: syntheticMember.id
      })
    });
    const bodyMissing = await resMissing.json();
    if (resMissing.status !== 400) {
      throw new Error(`Expected HTTP 400 for missing header, got ${resMissing.status}`);
    }
    if (bodyMissing.error !== 'X-Idempotency-Key header is required for payment requests.') {
      throw new Error(`Unexpected error message: ${bodyMissing.error}`);
    }
    console.log('✓ Test 1 Passed: Real HTTP endpoint returned 400 with expected error message.');

    // -------------------------------------------------------------
    // Test 2: Real HTTP call with body-only key returns HTTP 400
    // -------------------------------------------------------------
    console.log('\n--- Test 2: Body-only idempotency key without header returns HTTP 400 ---');
    const resBodyOnly = await fetch(`${baseUrl}/api/payments`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        amount: 200,
        mode: 'Cash',
        date: '2026-09-27',
        status: 'Completed',
        member_id: syntheticMember.id,
        idempotencyKey: randomUUID()
      })
    });
    const bodyBodyOnly = await resBodyOnly.json();
    if (resBodyOnly.status !== 400) {
      throw new Error(`Expected HTTP 400 for body-only key, got ${resBodyOnly.status}`);
    }
    if (bodyBodyOnly.error !== 'X-Idempotency-Key header is required for payment requests.') {
      throw new Error(`Unexpected error message: ${bodyBodyOnly.error}`);
    }
    console.log('✓ Test 2 Passed: Body-only key rejected with HTTP 400; header strictly required.');

    // -------------------------------------------------------------
    // Test 3: Real HTTP call with invalid UUID format returns HTTP 400
    // -------------------------------------------------------------
    console.log('\n--- Test 3: Invalid UUID / non-UUIDv4 returns HTTP 400 ---');
    const resInvalidUuid = await fetch(`${baseUrl}/api/payments`, {
      method: 'POST',
      headers: {
        ...authHeaders,
        'X-Idempotency-Key': 'not-a-valid-uuidv4'
      },
      body: JSON.stringify({
        amount: 200,
        mode: 'Cash',
        date: '2026-09-27',
        status: 'Completed',
        member_id: syntheticMember.id
      })
    });
    const bodyInvalidUuid = await resInvalidUuid.json();
    if (resInvalidUuid.status !== 400) {
      throw new Error(`Expected HTTP 400 for invalid UUID, got ${resInvalidUuid.status}`);
    }
    if (bodyInvalidUuid.error !== 'Invalid X-Idempotency-Key format. Must be a valid UUIDv4.') {
      throw new Error(`Unexpected error message: ${bodyInvalidUuid.error}`);
    }
    console.log('✓ Test 3 Passed: Non-UUIDv4 key rejected with HTTP 400.');

    // -------------------------------------------------------------
    // Test 4: Real HTTP call with valid canonical UUIDv4 succeeds (HTTP 201)
    // -------------------------------------------------------------
    console.log('\n--- Test 4: Valid UUIDv4 payment succeeds via real HTTP endpoint ---');
    const paymentKey1 = randomUUID();
    const resSuccess = await fetch(`${baseUrl}/api/payments`, {
      method: 'POST',
      headers: {
        ...authHeaders,
        'X-Idempotency-Key': paymentKey1
      },
      body: JSON.stringify({
        amount: 300,
        mode: 'UPI',
        date: '2026-09-27',
        status: 'Completed',
        member_id: syntheticMember.id
      })
    });
    const bodySuccess = await resSuccess.json();
    if (resSuccess.status !== 201) {
      throw new Error(`Expected HTTP 201, got ${resSuccess.status}: ${JSON.stringify(bodySuccess)}`);
    }
    if (bodySuccess.idempotencyKey !== paymentKey1) {
      throw new Error(`Expected recorded idempotencyKey to match ${paymentKey1}`);
    }
    console.log('✓ Test 4 Passed: Payment recorded with HTTP 201; idempotencyKey saved.');

    // -------------------------------------------------------------
    // Test 5: Identical retry via real HTTP endpoint returns HTTP 200 Replayed
    // -------------------------------------------------------------
    console.log('\n--- Test 5: Identical HTTP retry returns HTTP 200 Replayed ---');
    const resRetry = await fetch(`${baseUrl}/api/payments`, {
      method: 'POST',
      headers: {
        ...authHeaders,
        'X-Idempotency-Key': paymentKey1
      },
      body: JSON.stringify({
        amount: 300,
        mode: 'UPI',
        date: '2026-09-27',
        status: 'Completed',
        member_id: syntheticMember.id
      })
    });
    const bodyRetry = await resRetry.json();
    if (resRetry.status !== 200) {
      throw new Error(`Expected HTTP 200 on retry, got ${resRetry.status}: ${JSON.stringify(bodyRetry)}`);
    }
    if (!bodyRetry.idempotency_replayed) {
      throw new Error('Expected idempotency_replayed: true');
    }

    // Verify dues were deducted only ONCE
    const cycleAfterRetry = await prisma.membershipCycle.findUnique({
      where: { id: syntheticCycle.id }
    });
    const memberAfterRetry = await prisma.member.findUnique({
      where: { id: syntheticMember.id }
    });
    if (cycleAfterRetry?.amountPaid !== 300 || cycleAfterRetry?.balanceDue !== 700) {
      throw new Error(`Cycle dues incorrect after retry: paid=${cycleAfterRetry?.amountPaid}, due=${cycleAfterRetry?.balanceDue}`);
    }
    if (memberAfterRetry?.pending_dues !== 700) {
      throw new Error(`Member dues incorrect after retry: dues=${memberAfterRetry?.pending_dues}`);
    }
    console.log('✓ Test 5 Passed: HTTP retry safely replayed; dues deducted only once.');

    // -------------------------------------------------------------
    // Test 6: Retry with conflicting payment date returns HTTP 409 Conflict
    // -------------------------------------------------------------
    console.log('\n--- Test 6: Retry with conflicting payment date returns HTTP 409 Conflict ---');
    const resDateConflict = await fetch(`${baseUrl}/api/payments`, {
      method: 'POST',
      headers: {
        ...authHeaders,
        'X-Idempotency-Key': paymentKey1
      },
      body: JSON.stringify({
        amount: 300,
        mode: 'UPI',
        date: '2026-09-28', // CONFLICTING DATE
        status: 'Completed',
        member_id: syntheticMember.id
      })
    });
    const bodyDateConflict = await resDateConflict.json();
    if (resDateConflict.status !== 409) {
      throw new Error(`Expected HTTP 409 for date conflict, got ${resDateConflict.status}`);
    }
    if (bodyDateConflict.error !== 'Conflict: Idempotency key already used for a different payment request.') {
      throw new Error(`Unexpected conflict message: ${bodyDateConflict.error}`);
    }
    console.log('✓ Test 6 Passed: Conflicting date with same key returns HTTP 409 Conflict.');

    // -------------------------------------------------------------
    // Test 7: Retry with conflicting amount returns HTTP 409 Conflict
    // -------------------------------------------------------------
    console.log('\n--- Test 7: Retry with conflicting amount returns HTTP 409 Conflict ---');
    const resAmountConflict = await fetch(`${baseUrl}/api/payments`, {
      method: 'POST',
      headers: {
        ...authHeaders,
        'X-Idempotency-Key': paymentKey1
      },
      body: JSON.stringify({
        amount: 500, // CONFLICTING AMOUNT
        mode: 'UPI',
        date: '2026-09-27',
        status: 'Completed',
        member_id: syntheticMember.id
      })
    });
    const bodyAmountConflict = await resAmountConflict.json();
    if (resAmountConflict.status !== 409) {
      throw new Error(`Expected HTTP 409 for amount conflict, got ${resAmountConflict.status}`);
    }
    console.log('✓ Test 7 Passed: Conflicting amount with same key returns HTTP 409 Conflict.');

    // -------------------------------------------------------------
    // Test 8: Genuine concurrent HTTP requests with same key
    // -------------------------------------------------------------
    console.log('\n--- Test 8: Genuine concurrent HTTP requests using the same key ---');
    const concurrentKey = randomUUID();
    const payload = JSON.stringify({
      amount: 200,
      mode: 'Cash',
      date: '2026-09-27',
      status: 'Completed',
      member_id: syntheticMember.id
    });

    const [respA, respB] = await Promise.all([
      fetch(`${baseUrl}/api/payments`, {
        method: 'POST',
        headers: {
          ...authHeaders,
          'X-Idempotency-Key': concurrentKey
        },
        body: payload
      }),
      fetch(`${baseUrl}/api/payments`, {
        method: 'POST',
        headers: {
          ...authHeaders,
          'X-Idempotency-Key': concurrentKey
        },
        body: payload
      })
    ]);

    const statusA = respA.status;
    const statusB = respB.status;
    const dataA = await respA.json();
    const dataB = await respB.json();

    console.log(`Concurrent responses: Request A = ${statusA}, Request B = ${statusB}`);

    const statuses = [statusA, statusB].sort();
    // One must be 201 (winner), and the other must be 200 (loser that safely polled and replayed)
    if (statuses[0] !== 200 || statuses[1] !== 201) {
      throw new Error(`Expected one 201 and one 200 from concurrent requests, got ${statusA} and ${statusB}`);
    }

    const replayedBody = statusA === 200 ? dataA : dataB;
    const createdBody = statusA === 201 ? dataA : dataB;
    if (!replayedBody.idempotency_replayed) {
      throw new Error('Expected 200 response to have idempotency_replayed: true');
    }
    if (replayedBody.id !== createdBody.id) {
      throw new Error('Expected both responses to return the same payment record ID');
    }

    // Verify exactly ONE payment exists in DB for concurrentKey
    const concurrentPayments = await prisma.payment.findMany({
      where: { idempotencyKey: concurrentKey }
    });
    if (concurrentPayments.length !== 1) {
      throw new Error(`Expected exactly 1 payment in DB for concurrentKey, found ${concurrentPayments.length}`);
    }

    // Verify dues were deducted only ONCE for the concurrent payment (300 from before + 200 now = 500 total paid)
    const finalCycle = await prisma.membershipCycle.findUnique({
      where: { id: syntheticCycle.id }
    });
    const finalMember = await prisma.member.findUnique({
      where: { id: syntheticMember.id }
    });
    if (finalCycle?.amountPaid !== 500 || finalCycle?.balanceDue !== 500) {
      throw new Error(`Final cycle dues incorrect: amountPaid=${finalCycle?.amountPaid}, balanceDue=${finalCycle?.balanceDue}`);
    }
    if (finalMember?.pending_dues !== 500) {
      throw new Error(`Final member dues incorrect: pending_dues=${finalMember?.pending_dues}`);
    }
    console.log('✓ Test 8 Passed: Concurrent HTTP requests safely resolved: exactly 1 payment recorded, dues deducted once, winner returns 201, concurrent request safely returns 200 replayed.');

  } finally {
    // Clean up all synthetic records created during this test
    console.log('\nCleaning up synthetic test records from development database...');
    await prisma.payment.deleteMany({
      where: { memberId: syntheticMember.id }
    });
    await prisma.membershipCycle.deleteMany({
      where: { memberId: syntheticMember.id }
    });
    await prisma.member.deleteMany({
      where: { id: syntheticMember.id }
    });
    console.log('✓ Synthetic test records deleted.');
  }

  // -------------------------------------------------------------
  // Verify Post-Test Invariants
  // -------------------------------------------------------------
  console.log('\n--- Post-Test Database Invariants & Count Check ---');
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
    ReminderDispatch: await prisma.reminderDispatch.count()
  };
  console.log('Post-test Database Counts:', postTestCounts);

  for (const [table, count] of Object.entries(baselineCounts)) {
    if (postTestCounts[table as keyof typeof postTestCounts] !== count) {
      throw new Error(`CRITICAL INVARIANT BREACH: Table ${table} leaked synthetic rows! Expected ${count}, got ${postTestCounts[table as keyof typeof postTestCounts]}`);
    }
  }
  console.log('✓ All database counts are 100.00% identical to baseline. Zero synthetic records leaked.');
  console.log('=== ALL 8 REAL HTTP TESTS COMPLETED SUCCESSFULLY ===');
}

runHttpVerificationSuite()
  .catch((e) => {
    console.error('Real HTTP Test execution failed:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
