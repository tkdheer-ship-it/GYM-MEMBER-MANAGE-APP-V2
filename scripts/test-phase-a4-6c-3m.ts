import { PrismaClient } from '@prisma/client';
import dotenv from 'dotenv';
import jwt from 'jsonwebtoken';
import crypto from 'crypto';
import { assertSafeForTestMutations } from './test-safety-guard';

dotenv.config({ override: true });

const prisma = new PrismaClient();

async function runTestSuite() {
  assertSafeForTestMutations('Phase A4.6C-3M tests');
  console.log('=== STARTING PHASE A4.6C-3M RENEWAL UI COMPATIBILITY TEST SUITE ===');

  // Verify running strictly against development database
  const dbUrl = process.env.DATABASE_URL || '';
  const host = dbUrl.match(/@([^/?:]+)/)?.[1] || '';
  console.log('Active DB Host:', host);

  if (host.includes('ep-flat-dawn-b3ds97mz')) {
    throw new Error('CRITICAL SAFETY FAILURE: Pointing to PRODUCTION database ep-flat-dawn-b3ds97mz! Halting immediately.');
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

  // Other gym for cross-tenant check
  const otherGym = await prisma.gym.findFirst({
    where: { id: { not: gymId } }
  });
  if (!otherGym) throw new Error('Could not find secondary gym for tenant isolation tests');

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
    // Test 1: Legacy member with zero old dues
    // -------------------------------------------------------------
    console.log('\n--- Test 1: Legacy Member with Zero Old Dues ---');
    const member1 = await prisma.member.create({
      data: {
        gymId,
        name: 'Synthetic Legacy Zero Dues',
        phone: '9897000101',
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

    // Check Eligibility
    const eligRes1 = await fetch(`${baseUrl}/api/members/${member1.id}/renewal-eligibility`, {
      headers: getAuthHeaders()
    });
    if (!eligRes1.ok) throw new Error(`Eligibility check failed: ${eligRes1.status}`);
    const elig1 = await eligRes1.json();
    console.log('Eligibility result for legacy member with 0 dues:', elig1);

    if (elig1.hasCycles !== false || elig1.isLegacy !== true || elig1.cycleCount !== 0) {
      throw new Error('Expected member to have 0 cycles and isLegacy = true');
    }
    if (elig1.eligible !== true || elig1.requiresManualReview !== false) {
      throw new Error('Expected member to be eligible with requiresManualReview = false');
    }
    console.log('✓ Eligibility check confirmed: Legacy member with 0 dues is ELIGIBLE.');

    // Execute Full Payment Renewal with UUIDv4 key
    const idempKey1 = crypto.randomUUID();
    syntheticRenewalKeys.push(idempKey1);

    const renewRes1 = await fetch(`${baseUrl}/api/members/${member1.id}/renew`, {
      method: 'POST',
      headers: getAuthHeaders(idempKey1),
      body: JSON.stringify({
        plan: 'Monthly',
        membership_fee: 1500,
        dues_enabled: false,
        amount_paid: 1500,
        payment_mode: 'UPI',
        renewal_date: '2026-09-28',
        original_expiry_date: '2026-09-01',
        original_pending_dues: 0
      })
    });
    if (!renewRes1.ok) throw new Error(`Renewal failed with status ${renewRes1.status}`);
    const renewData1 = await renewRes1.json();
    console.log('Renewal response:', renewData1.message);

    // Verify Cycle #1 created
    const cycles1 = await prisma.membershipCycle.findMany({
      where: { memberId: member1.id }
    });
    if (cycles1.length !== 1 || cycles1[0].cycleNumber !== 1) {
      throw new Error('Expected exactly 1 cycle created with cycleNumber = 1');
    }
    console.log('✓ Cycle #1 verified in database.');

    // Verify Idempotent Retry replay
    const retryRes1 = await fetch(`${baseUrl}/api/members/${member1.id}/renew`, {
      method: 'POST',
      headers: getAuthHeaders(idempKey1),
      body: JSON.stringify({
        plan: 'Monthly',
        membership_fee: 1500,
        dues_enabled: false,
        amount_paid: 1500,
        payment_mode: 'UPI',
        renewal_date: '2026-09-28',
        original_expiry_date: '2026-09-01',
        original_pending_dues: 0
      })
    });
    if (!retryRes1.ok) throw new Error(`Retry failed with status ${retryRes1.status}`);
    const retryData1 = await retryRes1.json();
    if (!retryData1.idempotency_replayed) {
      throw new Error('Expected idempotency_replayed = true on retry');
    }
    console.log('✓ Idempotent retry verified: identical receipt replayed cleanly.');

    // -------------------------------------------------------------
    // Test 2: Legacy member with old dues (Manual Review Required)
    // -------------------------------------------------------------
    console.log('\n--- Test 2: Legacy Member with Old Dues (Manual Review Required) ---');
    const member2 = await prisma.member.create({
      data: {
        gymId,
        name: 'Synthetic Legacy With Dues',
        phone: '9897000102',
        photo_url: 'https://i.pravatar.cc/150',
        plan: 'Monthly',
        status: 'Active',
        start_date: '2026-08-01',
        expiry_date: '2026-09-01',
        pending_dues: 750,
        due_date: '2026-09-15'
      }
    });
    syntheticMemberIds.push(member2.id);

    // Check Eligibility
    const eligRes2 = await fetch(`${baseUrl}/api/members/${member2.id}/renewal-eligibility`, {
      headers: getAuthHeaders()
    });
    if (!eligRes2.ok) throw new Error(`Eligibility check failed: ${eligRes2.status}`);
    const elig2 = await eligRes2.json();
    console.log('Eligibility result for legacy member with 750 dues:', elig2);

    if (elig2.hasCycles !== false || elig2.isLegacy !== true || elig2.pendingDues !== 750) {
      throw new Error('Expected member to have 0 cycles and pendingDues = 750');
    }
    if (elig2.eligible !== false || elig2.requiresManualReview !== true) {
      throw new Error('Expected eligible = false and requiresManualReview = true');
    }
    if (!elig2.reason || !elig2.reason.includes('Manual review required')) {
      throw new Error('Expected reason to state Manual review required');
    }
    console.log('✓ Eligibility check confirmed: Manual review required for legacy member with dues.');

    // Attempting renewal must be rejected by backend
    const idempKey2 = crypto.randomUUID();
    syntheticRenewalKeys.push(idempKey2);

    const renewRes2 = await fetch(`${baseUrl}/api/members/${member2.id}/renew`, {
      method: 'POST',
      headers: getAuthHeaders(idempKey2),
      body: JSON.stringify({
        plan: 'Monthly',
        membership_fee: 1500,
        dues_enabled: false,
        amount_paid: 2250,
        payment_mode: 'Cash',
        renewal_date: '2026-09-28',
        original_expiry_date: '2026-09-01',
        original_pending_dues: 750
      })
    });
    if (renewRes2.status !== 400) {
      throw new Error(`Expected HTTP 400 for legacy member with dues, got ${renewRes2.status}`);
    }
    const errData2 = await renewRes2.json();
    console.log('Backend response as expected:', errData2.error);
    if (!errData2.error.includes('Manual review required')) {
      throw new Error('Expected error message to explain Manual review required');
    }
    console.log('✓ Backend rejection confirmed: Legacy member with old dues blocked from renewal.');

    // -------------------------------------------------------------
    // Test 3: Existing cycle-aware member with dues (Mixed-Cycle Rules)
    // -------------------------------------------------------------
    console.log('\n--- Test 3: Existing Cycle-Aware Member with Dues ---');
    const member3 = await prisma.member.create({
      data: {
        gymId,
        name: 'Synthetic Cycle-Aware With Dues',
        phone: '9897000103',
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

    // Create Cycle #1 for member3
    await prisma.membershipCycle.create({
      data: {
        gymId,
        memberId: member3.id,
        cycleNumber: 1,
        planName: 'Monthly',
        planDurationMonths: 1,
        planPrice: 1500,
        startDate: '2026-08-01',
        expiryDate: '2026-09-01',
        dueDate: '2026-09-15',
        amountPaid: 1000,
        balanceDue: 500,
        status: 'EXPIRED',
        reconciliationStatus: 'VERIFIED',
        isLegacy: false
      }
    });

    // Check Eligibility
    const eligRes3 = await fetch(`${baseUrl}/api/members/${member3.id}/renewal-eligibility`, {
      headers: getAuthHeaders()
    });
    if (!eligRes3.ok) throw new Error(`Eligibility check failed: ${eligRes3.status}`);
    const elig3 = await eligRes3.json();
    console.log('Eligibility result for cycle-aware member with dues:', elig3);

    if (elig3.hasCycles !== true || elig3.isLegacy !== false || elig3.cycleCount !== 1) {
      throw new Error('Expected cycle-aware member with cycleCount = 1');
    }
    if (elig3.eligible !== true || elig3.requiresManualReview !== false) {
      throw new Error('Expected cycle-aware member to be ELIGIBLE (not blocked by manual review)');
    }
    console.log('✓ Eligibility check confirmed: Cycle-aware member with dues IS eligible.');

    // Attempt mixed-cycle payment (amount_paid = 2000 > membership_fee 1500, attempting to pay old dues + new fee together) -> Must be rejected with HTTP 400
    const idempKey3Fail = crypto.randomUUID();
    syntheticRenewalKeys.push(idempKey3Fail);

    const mixedFailRes = await fetch(`${baseUrl}/api/members/${member3.id}/renew`, {
      method: 'POST',
      headers: getAuthHeaders(idempKey3Fail),
      body: JSON.stringify({
        plan: 'Monthly',
        membership_fee: 1500,
        dues_enabled: true,
        amount_paid: 2000,
        payment_mode: 'Cash',
        renewal_date: '2026-09-28',
        original_expiry_date: '2026-09-01',
        original_pending_dues: 500
      })
    });
    if (mixedFailRes.status !== 400) {
      throw new Error(`Expected HTTP 400 for mixed-cycle payment, got ${mixedFailRes.status}`);
    }
    const mixedFailData = await mixedFailRes.json();
    console.log('Mixed-cycle payment rejected as expected:', mixedFailData.error);
    if (!mixedFailData.error.includes('Mixed-cycle payment rejected')) {
      throw new Error('Expected Mixed-cycle payment rejected error');
    }
    console.log('✓ Mixed-cycle payment rejection verified.');

    // Execute valid renewal with dues deferred (amount_paid = 0)
    const idempKey3Success = crypto.randomUUID();
    syntheticRenewalKeys.push(idempKey3Success);

    const validRenewRes3 = await fetch(`${baseUrl}/api/members/${member3.id}/renew`, {
      method: 'POST',
      headers: getAuthHeaders(idempKey3Success),
      body: JSON.stringify({
        plan: 'Monthly',
        membership_fee: 1500,
        dues_enabled: true,
        amount_paid: 0,
        renewal_date: '2026-09-28',
        original_expiry_date: '2026-09-01',
        original_pending_dues: 500
      })
    });
    if (!validRenewRes3.ok) {
      const err = await validRenewRes3.json();
      throw new Error(`Valid renewal failed: ${err.error}`);
    }
    const validData3 = await validRenewRes3.json();
    console.log('Valid cycle-aware renewal with dues deferred:', validData3.message);

    // Verify Cycle #2 created
    const cycles3 = await prisma.membershipCycle.findMany({
      where: { memberId: member3.id },
      orderBy: { cycleNumber: 'asc' }
    });
    if (cycles3.length !== 2 || cycles3[1].cycleNumber !== 2) {
      throw new Error('Expected exactly 2 cycles with cycleNumber = 2');
    }
    console.log('✓ Cycle #2 confirmed created in database.');

    // -------------------------------------------------------------
    // Test 3B: Cycle-Aware Member with Old Dues (Prompt Example Scenario)
    // Previous cycle outstanding: ₹500
    // New renewal fee: ₹1,500
    // If ₹600 paid: Previous cycle dues: ₹500, New cycle dues: ₹900, Total outstanding: ₹1,400
    // -------------------------------------------------------------
    console.log('\n--- Test 3B: Financial Invariant Verification (Cycle-Aware with Old Dues) ---');
    const member3B = await prisma.member.create({
      data: {
        gymId,
        name: 'Synthetic Financial Invariant Member',
        phone: '9897000109',
        photo_url: 'https://i.pravatar.cc/150',
        plan: 'Monthly',
        status: 'Active',
        start_date: '2026-08-01',
        expiry_date: '2026-09-01',
        pending_dues: 500,
        due_date: '2026-09-15'
      }
    });
    syntheticMemberIds.push(member3B.id);

    // Create Cycle #1 with outstanding 500
    await prisma.membershipCycle.create({
      data: {
        gymId,
        memberId: member3B.id,
        cycleNumber: 1,
        planName: 'Monthly',
        planDurationMonths: 1,
        planPrice: 1500,
        startDate: '2026-08-01',
        expiryDate: '2026-09-01',
        dueDate: '2026-09-15',
        amountPaid: 1000,
        balanceDue: 500,
        status: 'EXPIRED',
        reconciliationStatus: 'VERIFIED',
        isLegacy: false
      }
    });

    const idempKey3B = crypto.randomUUID();
    syntheticRenewalKeys.push(idempKey3B);

    // Renew with ₹600 paid toward the ₹1500 renewal fee
    const renew3BRes = await fetch(`${baseUrl}/api/members/${member3B.id}/renew`, {
      method: 'POST',
      headers: getAuthHeaders(idempKey3B),
      body: JSON.stringify({
        plan: 'Monthly',
        membership_fee: 1500,
        dues_enabled: true,
        amount_paid: 600,
        payment_mode: 'UPI',
        renewal_date: '2026-09-28',
        original_expiry_date: '2026-09-01',
        original_pending_dues: 500
      })
    });
    if (!renew3BRes.ok) {
      const err = await renew3BRes.json();
      throw new Error(`Renewal failed for prompt scenario 3B: ${err.error}`);
    }

    // Verify Cycle #1 and Cycle #2 balances and member pending dues
    const updatedMember3B = await prisma.member.findUnique({ where: { id: member3B.id } });
    const cycles3B = await prisma.membershipCycle.findMany({
      where: { memberId: member3B.id },
      orderBy: { cycleNumber: 'asc' }
    });

    if (cycles3B[0].balanceDue !== 500) {
      throw new Error(`Expected Cycle #1 previous dues to remain 500, got ${cycles3B[0].balanceDue}`);
    }
    if (cycles3B[1].amountPaid !== 600) {
      throw new Error(`Expected Cycle #2 amountPaid to be 600, got ${cycles3B[1].amountPaid}`);
    }
    if (cycles3B[1].balanceDue !== 900) {
      throw new Error(`Expected Cycle #2 new cycle due to be 900, got ${cycles3B[1].balanceDue}`);
    }
    if (updatedMember3B?.pending_dues !== 1400) {
      throw new Error(`Expected member total outstanding to be 1400 (500 + 900), got ${updatedMember3B?.pending_dues}`);
    }

    // Verify payment record was allocated to Cycle #2 only, NOT across cycles
    const payments3B = await prisma.payment.findMany({
      where: { memberId: member3B.id }
    });
    const renewalPayment3B = payments3B.find(p => p.amount === 600);
    if (!renewalPayment3B) {
      throw new Error('Expected payment record of ₹600 for renewal');
    }
    if (renewalPayment3B.cycleId !== cycles3B[1].id) {
      throw new Error(`Expected payment cycleId to be Cycle #2 (${cycles3B[1].id}), got ${renewalPayment3B.cycleId}`);
    }
    console.log('✓ Financial invariant verified: ₹600 paid toward new cycle -> Previous cycle dues: ₹500, New cycle dues: ₹900, Total outstanding: ₹1,400. Payment assigned strictly to new cycle.');

    // -------------------------------------------------------------
    // Test 4: Partial Payment Renewal (Legacy member with 0 dues)
    // -------------------------------------------------------------
    console.log('\n--- Test 4: Partial Payment Renewal (Legacy Member) ---');
    const member4 = await prisma.member.create({
      data: {
        gymId,
        name: 'Synthetic Partial Pay Legacy',
        phone: '9897000104',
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

    const idempKey4 = crypto.randomUUID();
    syntheticRenewalKeys.push(idempKey4);

    const renewRes4 = await fetch(`${baseUrl}/api/members/${member4.id}/renew`, {
      method: 'POST',
      headers: getAuthHeaders(idempKey4),
      body: JSON.stringify({
        plan: 'Monthly',
        membership_fee: 1500,
        dues_enabled: true,
        amount_paid: 600,
        payment_mode: 'Cash',
        renewal_date: '2026-09-28',
        original_expiry_date: '2026-09-01',
        original_pending_dues: 0,
        due_date: '2026-10-15'
      })
    });
    if (!renewRes4.ok) throw new Error(`Partial payment renewal failed: ${renewRes4.status}`);
    const renewData4 = await renewRes4.json();
    console.log('Partial renewal response:', renewData4.message);

    const cycle4 = await prisma.membershipCycle.findFirst({
      where: { memberId: member4.id }
    });
    if (!cycle4 || cycle4.amountPaid !== 600 || cycle4.balanceDue !== 900) {
      throw new Error(`Cycle #1 financial breakdown wrong: amountPaid=${cycle4?.amountPaid}, balanceDue=${cycle4?.balanceDue}`);
    }
    console.log('✓ Partial payment renewal confirmed: Cycle #1 amountPaid=600, balanceDue=900.');

    // -------------------------------------------------------------
    // Test 5: Zero Payment Renewal (Dues Deferred)
    // -------------------------------------------------------------
    console.log('\n--- Test 5: Zero-Payment Renewal (Dues Deferred) ---');
    const member5 = await prisma.member.create({
      data: {
        gymId,
        name: 'Synthetic Zero Pay Legacy',
        phone: '9897000105',
        photo_url: 'https://i.pravatar.cc/150',
        plan: 'Monthly',
        status: 'Active',
        start_date: '2026-08-01',
        expiry_date: '2026-09-01',
        pending_dues: 0,
        due_date: null
      }
    });
    syntheticMemberIds.push(member5.id);

    const idempKey5 = crypto.randomUUID();
    syntheticRenewalKeys.push(idempKey5);

    const renewRes5 = await fetch(`${baseUrl}/api/members/${member5.id}/renew`, {
      method: 'POST',
      headers: getAuthHeaders(idempKey5),
      body: JSON.stringify({
        plan: 'Monthly',
        membership_fee: 1500,
        dues_enabled: true,
        amount_paid: 0,
        renewal_date: '2026-09-28',
        original_expiry_date: '2026-09-01',
        original_pending_dues: 0
      })
    });
    if (!renewRes5.ok) throw new Error(`Zero-payment renewal failed: ${renewRes5.status}`);
    const renewData5 = await renewRes5.json();
    console.log('Zero payment renewal response:', renewData5.message);

    const cycle5 = await prisma.membershipCycle.findFirst({
      where: { memberId: member5.id }
    });
    if (!cycle5 || cycle5.amountPaid !== 0 || cycle5.balanceDue !== 1500) {
      throw new Error(`Cycle #1 breakdown wrong: amountPaid=${cycle5?.amountPaid}, balanceDue=${cycle5?.balanceDue}`);
    }
    console.log('✓ Zero-payment renewal confirmed: Cycle #1 amountPaid=0, balanceDue=1500.');

    // -------------------------------------------------------------
    // Test 6: Cross-Gym Tenant Isolation on Eligibility
    // -------------------------------------------------------------
    console.log('\n--- Test 6: Cross-Gym Tenant Isolation on Eligibility ---');
    const memberOtherGym = await prisma.member.create({
      data: {
        gymId: otherGym.id,
        name: 'Synthetic Other Gym Member',
        phone: '9897000999',
        photo_url: 'https://i.pravatar.cc/150',
        plan: 'Monthly',
        status: 'Active',
        start_date: '2026-08-01',
        expiry_date: '2026-09-01',
        pending_dues: 0,
        due_date: null
      }
    });
    syntheticMemberIds.push(memberOtherGym.id);

    const crossRes = await fetch(`${baseUrl}/api/members/${memberOtherGym.id}/renewal-eligibility`, {
      headers: getAuthHeaders()
    });
    if (crossRes.status !== 404) {
      throw new Error(`Expected HTTP 404 for other gym member, got ${crossRes.status}`);
    }
    console.log('✓ Cross-gym isolation verified: HTTP 404 returned for other gym member.');

  } finally {
    // Clean up all synthetic records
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
      await prisma.renewalRequest.deleteMany({
        where: { memberId: { in: syntheticMemberIds } }
      });
      await prisma.member.deleteMany({
        where: { id: { in: syntheticMemberIds } }
      });
    }
    console.log('✓ Synthetic test records cleaned up.');
  }

  // Final Invariant Check
  console.log('\n--- Final Database Invariant & Row Count Check ---');
  const postCounts = {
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
  console.log('Post-test Database Counts:', postCounts);

  for (const [table, count] of Object.entries(baselineCounts)) {
    if (postCounts[table as keyof typeof postCounts] !== count) {
      throw new Error(`CRITICAL INVARIANT BREACH: Table ${table} count changed! Expected ${count}, got ${postCounts[table as keyof typeof postCounts]}`);
    }
  }
  console.log('✓ All 11 database table counts are 100.00% identical to baseline. Zero synthetic records leaked.');
  console.log('=== ALL PHASE A4.6C-3M TEST SCENARIOS PASSED ===');
}

runTestSuite()
  .catch((err) => {
    console.error('Test execution failed:', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
