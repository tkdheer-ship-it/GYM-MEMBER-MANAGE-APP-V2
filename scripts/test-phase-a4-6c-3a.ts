import { PrismaClient } from '@prisma/client';
import dotenv from 'dotenv';
import jwt from 'jsonwebtoken';
import { randomUUID } from 'crypto';
import { assertSafeForTestMutations } from './test-safety-guard';

dotenv.config({ override: true });

const prisma = new PrismaClient();

async function runTestSuite() {
  assertSafeForTestMutations('Phase A4.6C-3A tests');
  console.log('=== STARTING PHASE A4.6C-3A FORWARD-ONLY LEGACY RENEWALS TEST SUITE ===');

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
  const authHeaders = {
    'Content-Type': 'application/json',
    Cookie: `auth_token=${authToken}`,
    get 'X-Idempotency-Key'() {
      return randomUUID();
    }
  };

  const syntheticMemberIds: string[] = [];

  try {
    // -------------------------------------------------------------
    // Test 1: Legacy member with zero old dues — Full renewal payment
    // -------------------------------------------------------------
    console.log('\n--- Test 1: Legacy member with zero old dues (Full renewal payment) ---');
    const member1 = await prisma.member.create({
      data: {
        gymId,
        name: 'Synthetic Legacy Full Pay',
        phone: '9894000111',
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

    const res1 = await fetch(`${baseUrl}/api/members/${member1.id}/renew`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        plan: 'Monthly',
        membership_fee: 1000,
        dues_enabled: false,
        renewal_date: '2026-09-27',
        payment_mode: 'UPI',
        original_expiry_date: '2026-09-01',
        original_pending_dues: 0
      })
    });

    const body1 = await res1.json();
    if (res1.status !== 200) {
      throw new Error(`Test 1 Failed: Expected 200, got ${res1.status}: ${JSON.stringify(body1)}`);
    }
    if (body1.renewal.cycleNumber !== 1) {
      throw new Error(`Expected cycleNumber = 1, got ${body1.renewal.cycleNumber}`);
    }
    if (!body1.renewal.cycleId) {
      throw new Error('Expected cycleId in renewal response');
    }
    if (body1.renewal.amountPaid !== 1000 || body1.renewal.pendingDues !== 0) {
      throw new Error(`Unexpected amounts: paid=${body1.renewal.amountPaid}, dues=${body1.renewal.pendingDues}`);
    }

    // Verify DB Cycle #1
    const cycle1 = await prisma.membershipCycle.findUnique({
      where: { id: body1.renewal.cycleId }
    });
    if (!cycle1) throw new Error('Cycle #1 not found in database');
    if (cycle1.cycleNumber !== 1) throw new Error('CycleNumber in DB != 1');
    if (cycle1.isLegacy !== false) throw new Error('Expected isLegacy = false');
    if (cycle1.reconciliationStatus !== 'VERIFIED') throw new Error('Expected reconciliationStatus = VERIFIED');
    if (cycle1.planPrice !== 1000 || cycle1.amountPaid !== 1000 || cycle1.balanceDue !== 0) {
      throw new Error(`Cycle financials wrong: price=${cycle1.planPrice}, paid=${cycle1.amountPaid}, due=${cycle1.balanceDue}`);
    }
    if (cycle1.startDate !== '2026-09-27' || cycle1.expiryDate !== '2026-10-27') {
      throw new Error(`Cycle dates wrong: start=${cycle1.startDate}, expiry=${cycle1.expiryDate}`);
    }

    // Verify Payment linked to Cycle #1
    const payments1 = await prisma.payment.findMany({
      where: { memberId: member1.id }
    });
    if (payments1.length !== 1) throw new Error(`Expected 1 payment, found ${payments1.length}`);
    if (payments1[0].cycleId !== cycle1.id) throw new Error(`Payment cycleId != cycle.id`);
    if (payments1[0].amount !== 1000) throw new Error(`Payment amount != 1000`);

    console.log('✓ Test 1 Passed: Legacy member renewal created Cycle #1 with full payment linked and VERIFIED status.');

    // -------------------------------------------------------------
    // Test 2: Legacy member with zero old dues — Partial renewal payment
    // -------------------------------------------------------------
    console.log('\n--- Test 2: Legacy member with zero old dues (Partial renewal payment) ---');
    const member2 = await prisma.member.create({
      data: {
        gymId,
        name: 'Synthetic Legacy Partial Pay',
        phone: '9894000222',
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

    const res2 = await fetch(`${baseUrl}/api/members/${member2.id}/renew`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        plan: 'Monthly',
        membership_fee: 1000,
        dues_enabled: true,
        amount_paid: 400,
        due_date: '2026-10-15',
        renewal_date: '2026-09-27',
        payment_mode: 'Cash',
        original_expiry_date: '2026-09-01',
        original_pending_dues: 0
      })
    });

    const body2 = await res2.json();
    if (res2.status !== 200) {
      throw new Error(`Test 2 Failed: Expected 200, got ${res2.status}: ${JSON.stringify(body2)}`);
    }
    if (body2.renewal.cycleNumber !== 1) {
      throw new Error(`Expected cycleNumber = 1, got ${body2.renewal.cycleNumber}`);
    }
    if (body2.renewal.amountPaid !== 400 || body2.renewal.pendingDues !== 600) {
      throw new Error(`Amounts wrong: paid=${body2.renewal.amountPaid}, dues=${body2.renewal.pendingDues}`);
    }

    const cycle2 = await prisma.membershipCycle.findUnique({
      where: { id: body2.renewal.cycleId }
    });
    if (!cycle2) throw new Error('Cycle #1 not found in database');
    if (cycle2.planPrice !== 1000 || cycle2.amountPaid !== 400 || cycle2.balanceDue !== 600) {
      throw new Error(`Cycle 2 financials wrong: price=${cycle2.planPrice}, paid=${cycle2.amountPaid}, due=${cycle2.balanceDue}`);
    }
    if (cycle2.dueDate !== '2026-10-15') {
      throw new Error(`Cycle 2 due_date wrong: ${cycle2.dueDate}`);
    }

    // Verify member pending dues updated
    const updatedMember2 = await prisma.member.findUnique({ where: { id: member2.id } });
    if (updatedMember2?.pending_dues !== 600 || updatedMember2?.due_date !== '2026-10-15') {
      throw new Error(`Member dues wrong: pending=${updatedMember2?.pending_dues}, due_date=${updatedMember2?.due_date}`);
    }

    console.log('✓ Test 2 Passed: Partial payment created Cycle #1 with balanceDue = 600, amountPaid = 400, and dueDate documented.');

    // -------------------------------------------------------------
    // Test 3: Legacy member with old pending dues > 0 — Rejected
    // -------------------------------------------------------------
    console.log('\n--- Test 3: Legacy member with pre-existing dues > 0 is rejected with manual review required ---');
    const member3 = await prisma.member.create({
      data: {
        gymId,
        name: 'Synthetic Legacy With Dues',
        phone: '9894000333',
        photo_url: 'https://i.pravatar.cc/150',
        plan: 'Monthly',
        status: 'Active',
        start_date: '2026-08-01',
        expiry_date: '2026-09-01',
        pending_dues: 500,
        due_date: '2026-09-15'
      }
    });
    syntheticMemberIds.push(member3.id);

    const res3 = await fetch(`${baseUrl}/api/members/${member3.id}/renew`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        plan: 'Monthly',
        membership_fee: 1000,
        dues_enabled: false,
        renewal_date: '2026-09-27',
        payment_mode: 'UPI',
        original_expiry_date: '2026-09-01',
        original_pending_dues: 500
      })
    });

    const body3 = await res3.json();
    if (res3.status !== 400) {
      throw new Error(`Expected 400 for legacy member with old dues, got ${res3.status}: ${JSON.stringify(body3)}`);
    }
    if (!body3.error || !body3.error.includes('Manual review required: Member has pre-existing unverified outstanding dues')) {
      throw new Error(`Unexpected error message: ${body3.error}`);
    }

    // Verify no cycle or payment was created
    const cycles3 = await prisma.membershipCycle.findMany({ where: { memberId: member3.id } });
    if (cycles3.length !== 0) throw new Error('A cycle was improperly created for legacy member with dues!');
    const payments3 = await prisma.payment.findMany({ where: { memberId: member3.id } });
    if (payments3.length !== 0) throw new Error('A payment was improperly recorded!');

    console.log('✓ Test 3 Passed: Legacy member with pre-existing dues rejected with explicit manual-review requirement.');

    // -------------------------------------------------------------
    // Test 4: Existing cycle-aware member advances to Cycle #2
    // -------------------------------------------------------------
    console.log('\n--- Test 4: Existing cycle-aware member creates Cycle #2 ---');
    const member4 = await prisma.member.create({
      data: {
        gymId,
        name: 'Synthetic Cycle-Aware Member',
        phone: '9894000444',
        photo_url: 'https://i.pravatar.cc/150',
        plan: 'Monthly',
        status: 'Active',
        start_date: '2026-08-01',
        expiry_date: '2026-09-01',
        pending_dues: 0,
        due_date: null
      }
    });
    syntheticMemberIds.push(member4.id);

    await prisma.membershipCycle.create({
      data: {
        gymId,
        memberId: member4.id,
        cycleNumber: 1,
        planName: 'Monthly',
        planDurationMonths: 1,
        planPrice: 1000,
        startDate: '2026-08-01',
        expiryDate: '2026-09-01',
        amountPaid: 1000,
        balanceDue: 0,
        status: 'EXPIRED',
        reconciliationStatus: 'VERIFIED',
        isLegacy: false
      }
    });

    const res4 = await fetch(`${baseUrl}/api/members/${member4.id}/renew`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        plan: 'Monthly',
        membership_fee: 1000,
        dues_enabled: false,
        renewal_date: '2026-09-27',
        payment_mode: 'UPI',
        original_expiry_date: '2026-09-01',
        original_pending_dues: 0
      })
    });

    const body4 = await res4.json();
    if (res4.status !== 200) {
      throw new Error(`Test 4 Failed: Expected 200, got ${res4.status}: ${JSON.stringify(body4)}`);
    }
    if (body4.renewal.cycleNumber !== 2) {
      throw new Error(`Expected cycleNumber = 2, got ${body4.renewal.cycleNumber}`);
    }

    const allCycles4 = await prisma.membershipCycle.findMany({
      where: { memberId: member4.id },
      orderBy: { cycleNumber: 'asc' }
    });
    if (allCycles4.length !== 2) throw new Error(`Expected 2 cycles, found ${allCycles4.length}`);
    if (allCycles4[1].cycleNumber !== 2) throw new Error('Second cycle is not #2');

    console.log('✓ Test 4 Passed: Existing cycle-aware member safely advanced to Cycle #2.');

    // -------------------------------------------------------------
    // Test 5: Early renewal date handling (preserves remaining days)
    // -------------------------------------------------------------
    console.log('\n--- Test 5: Early renewal date handling (preserves remaining active days) ---');
    const member5 = await prisma.member.create({
      data: {
        gymId,
        name: 'Synthetic Early Renew Member',
        phone: '9894000555',
        photo_url: 'https://i.pravatar.cc/150',
        plan: 'Monthly',
        status: 'Active',
        start_date: '2026-09-15',
        expiry_date: '2026-10-15', // Future expiry
        pending_dues: 0,
        due_date: null
      }
    });
    syntheticMemberIds.push(member5.id);

    const res5 = await fetch(`${baseUrl}/api/members/${member5.id}/renew`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        plan: 'Monthly',
        membership_fee: 1000,
        dues_enabled: false,
        renewal_date: '2026-09-27', // Early renewal on Sept 27
        payment_mode: 'Cash',
        original_expiry_date: '2026-10-15',
        original_pending_dues: 0
      })
    });

    const body5 = await res5.json();
    if (res5.status !== 200) {
      throw new Error(`Test 5 Failed: Expected 200, got ${res5.status}: ${JSON.stringify(body5)}`);
    }
    if (body5.renewal.newExpiryDate !== '2026-11-15') {
      throw new Error(`Expected new expiry date 2026-11-15, got ${body5.renewal.newExpiryDate}`);
    }

    const cycle5 = await prisma.membershipCycle.findUnique({
      where: { id: body5.renewal.cycleId }
    });
    if (cycle5?.startDate !== '2026-10-15' || cycle5?.expiryDate !== '2026-11-15') {
      throw new Error(`Cycle dates wrong: start=${cycle5?.startDate}, exp=${cycle5?.expiryDate}`);
    }
    if (cycle5?.status !== 'SCHEDULED') {
      throw new Error(`Expected cycle status SCHEDULED for future cycle, got ${cycle5?.status}`);
    }

    console.log('✓ Test 5 Passed: Early renewal preserved remaining days, created SCHEDULED cycle from 2026-10-15 to 2026-11-15.');

    // -------------------------------------------------------------
    // Test 6: Repeated and concurrent renewal requests
    // -------------------------------------------------------------
    console.log('\n--- Test 6: Concurrent renewal requests collide safely (No duplicate cycles) ---');
    const member6 = await prisma.member.create({
      data: {
        gymId,
        name: 'Synthetic Concurrent Member',
        phone: '9894000666',
        photo_url: 'https://i.pravatar.cc/150',
        plan: 'Monthly',
        status: 'Active',
        start_date: '2026-08-01',
        expiry_date: '2026-09-01',
        pending_dues: 0,
        due_date: null
      }
    });
    syntheticMemberIds.push(member6.id);

    const renewalPayload = JSON.stringify({
      plan: 'Monthly',
      membership_fee: 1000,
      dues_enabled: false,
      renewal_date: '2026-09-27',
      payment_mode: 'UPI',
      original_expiry_date: '2026-09-01',
      original_pending_dues: 0
    });

    const [respA, respB] = await Promise.all([
      fetch(`${baseUrl}/api/members/${member6.id}/renew`, {
        method: 'POST',
        headers: authHeaders,
        body: renewalPayload
      }),
      fetch(`${baseUrl}/api/members/${member6.id}/renew`, {
        method: 'POST',
        headers: authHeaders,
        body: renewalPayload
      })
    ]);

    const statusA = respA.status;
    const statusB = respB.status;
    console.log(`Concurrent responses: Request A = ${statusA}, Request B = ${statusB}`);

    const statuses = [statusA, statusB].sort();
    if (statuses[0] !== 200 || statuses[1] !== 409) {
      throw new Error(`Expected one 200 and one 409 from concurrent renewals, got ${statusA} and ${statusB}`);
    }

    // Verify DB has strictly ONE cycle
    const cycles6 = await prisma.membershipCycle.findMany({
      where: { memberId: member6.id }
    });
    if (cycles6.length !== 1) {
      throw new Error(`Expected exactly 1 cycle in DB, found ${cycles6.length}`);
    }
    const payments6 = await prisma.payment.findMany({
      where: { memberId: member6.id }
    });
    if (payments6.length !== 1) {
      throw new Error(`Expected exactly 1 payment in DB, found ${payments6.length}`);
    }

    console.log('✓ Test 6 Passed: Concurrent renewal requests resolved safely with 1 winner (200) and 1 conflict (409). Exactly 1 cycle created.');

    // -------------------------------------------------------------
    // Test 7: Transaction rollback on failure
    // -------------------------------------------------------------
    console.log('\n--- Test 7: Transaction rollback on invalid parameters ---');
    const member7 = await prisma.member.create({
      data: {
        gymId,
        name: 'Synthetic Rollback Member',
        phone: '9894000777',
        photo_url: 'https://i.pravatar.cc/150',
        plan: 'Monthly',
        status: 'Active',
        start_date: '2026-08-01',
        expiry_date: '2026-09-01',
        pending_dues: 0,
        due_date: null
      }
    });
    syntheticMemberIds.push(member7.id);

    // Send invalid payment_mode ('Bitcoin')
    const res7 = await fetch(`${baseUrl}/api/members/${member7.id}/renew`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        plan: 'Monthly',
        membership_fee: 1000,
        dues_enabled: false,
        renewal_date: '2026-09-27',
        payment_mode: 'Bitcoin', // INVALID
        original_expiry_date: '2026-09-01',
        original_pending_dues: 0
      })
    });

    if (res7.status !== 400) {
      throw new Error(`Expected 400 for invalid payment mode, got ${res7.status}`);
    }

    // Verify atomic rollback
    const cycles7 = await prisma.membershipCycle.findMany({ where: { memberId: member7.id } });
    if (cycles7.length !== 0) throw new Error('Cycle was not rolled back!');
    const payments7 = await prisma.payment.findMany({ where: { memberId: member7.id } });
    if (payments7.length !== 0) throw new Error('Payment was not rolled back!');
    const member7After = await prisma.member.findUnique({ where: { id: member7.id } });
    if (member7After?.expiry_date !== '2026-09-01') throw new Error('Member expiry_date was modified!');

    console.log('✓ Test 7 Passed: Transaction rolled back completely on error (no cycles, no payments, no member mutations).');

  } finally {
    // Clean up all synthetic records created during this test
    console.log('\nCleaning up all synthetic test records from development database...');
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
    console.log('✓ Synthetic test records cleaned up.');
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
  console.log('=== ALL 7 TESTS COMPLETED SUCCESSFULLY ===');
}

runTestSuite()
  .catch((e) => {
    console.error('Test execution failed:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
