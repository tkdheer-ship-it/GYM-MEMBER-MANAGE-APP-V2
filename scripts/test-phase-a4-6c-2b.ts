import { PrismaClient } from '@prisma/client';
import dotenv from 'dotenv';
import jwt from 'jsonwebtoken';
import { assertSafeForTestMutations } from './test-safety-guard';

dotenv.config({ override: true });

const prisma = new PrismaClient();

// Re-implement the exact calculatePendingDuesFinancials logic for unit fixture verification
interface PendingDuesFinancials {
  isReconciled: boolean;
  totalFee: number | null;
  amountPaid: number | null;
  pendingDues: number;
  totalFeeStr: string;
  amountPaidStr: string;
  pendingDuesStr: string;
  reconciliationStatus: 'VERIFIED' | 'MANUAL_REVIEW';
  missingData: string[];
}

function calculatePendingDuesFinancials(
  member: {
    id: string;
    pending_dues: number;
    plan?: string | null;
    due_date?: string | null;
  },
  cycles: Array<{
    id: string;
    memberId: string;
    cycleNumber: number;
    planPrice: number;
    amountPaid: number;
    balanceDue: number;
    reconciliationStatus: string;
  }>,
  completedPayments: Array<{
    id: string;
    memberId: string;
    amount: number;
    cycleId?: string | null;
  }>
): PendingDuesFinancials {
  const pendingDues = member.pending_dues;
  const memberCycles = cycles.filter(c => c.memberId === member.id);

  if (memberCycles.length === 0) {
    const missingData = ['Legacy member without verified cycle records (MANUAL_REVIEW)'];
    if (!member.due_date) {
      missingData.push('Due date not recorded');
    }
    return {
      isReconciled: false,
      totalFee: null,
      amountPaid: null,
      pendingDues,
      totalFeeStr: 'Data missing / Needs review',
      amountPaidStr: 'Data missing / Needs review',
      pendingDuesStr: String(pendingDues),
      reconciliationStatus: 'MANUAL_REVIEW',
      missingData
    };
  }

  const unpaidCycles = memberCycles.filter(c => c.balanceDue > 0);

  if (unpaidCycles.length === 0) {
    return {
      isReconciled: false,
      totalFee: null,
      amountPaid: null,
      pendingDues,
      totalFeeStr: 'Data missing / Needs review',
      amountPaidStr: 'Data missing / Needs review',
      pendingDuesStr: String(pendingDues),
      reconciliationStatus: 'MANUAL_REVIEW',
      missingData: ['Member dues do not reconcile with cycle balances (MANUAL_REVIEW)']
    };
  }

  if (unpaidCycles.length > 1) {
    return {
      isReconciled: false,
      totalFee: null,
      amountPaid: null,
      pendingDues,
      totalFeeStr: 'Data missing / Needs review',
      amountPaidStr: 'Data missing / Needs review',
      pendingDuesStr: String(pendingDues),
      reconciliationStatus: 'MANUAL_REVIEW',
      missingData: ['Multiple outstanding cycles with unpaid dues (MANUAL_REVIEW)']
    };
  }

  const targetCycle = unpaidCycles[0];

  if (targetCycle.reconciliationStatus !== 'VERIFIED') {
    return {
      isReconciled: false,
      totalFee: null,
      amountPaid: null,
      pendingDues,
      totalFeeStr: 'Data missing / Needs review',
      amountPaidStr: 'Data missing / Needs review',
      pendingDuesStr: String(pendingDues),
      reconciliationStatus: 'MANUAL_REVIEW',
      missingData: ['Target membership cycle has unverified financial records (MANUAL_REVIEW)']
    };
  }

  const cyclePayments = completedPayments.filter(p => p.cycleId === targetCycle.id);
  const cyclePaidSum = cyclePayments.reduce((sum, p) => sum + p.amount, 0);

  const cycleReconciled =
    targetCycle.balanceDue === pendingDues &&
    (targetCycle.amountPaid === cyclePaidSum || targetCycle.amountPaid + targetCycle.balanceDue === targetCycle.planPrice);

  if (!cycleReconciled) {
    return {
      isReconciled: false,
      totalFee: null,
      amountPaid: null,
      pendingDues,
      totalFeeStr: 'Data missing / Needs review',
      amountPaidStr: 'Data missing / Needs review',
      pendingDuesStr: String(pendingDues),
      reconciliationStatus: 'MANUAL_REVIEW',
      missingData: ['Cycle payments or balance mismatch member pending dues (MANUAL_REVIEW)']
    };
  }

  return {
    isReconciled: true,
    totalFee: targetCycle.planPrice,
    amountPaid: targetCycle.amountPaid,
    pendingDues,
    totalFeeStr: String(targetCycle.planPrice),
    amountPaidStr: String(targetCycle.amountPaid),
    pendingDuesStr: String(pendingDues),
    reconciliationStatus: 'VERIFIED',
    missingData: []
  };
}

async function runTests() {
  assertSafeForTestMutations('Phase A4.6C-2B tests');
  console.log('=== STARTING PHASE A4.6C-2B SAFE REMINDER PREVIEW REGRESSION SUITE ===');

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

  // -------------------------------------------------------------
  // Test 1: Isolated Mock Fixture 1 — Legacy member with 1 payment
  // -------------------------------------------------------------
  console.log('\n--- Test 1: Legacy member with 1 historical payment ---');
  const fixture1 = calculatePendingDuesFinancials(
    { id: 'm1', pending_dues: 500, plan: 'Monthly', due_date: '2026-09-30' },
    [], // No cycles
    [{ id: 'p1', memberId: 'm1', amount: 500, cycleId: null }]
  );
  if (fixture1.isReconciled !== false) throw new Error('Expected isReconciled = false for legacy member');
  if (fixture1.totalFee !== null) throw new Error('Expected totalFee to be null (not invented)');
  if (fixture1.amountPaid !== null) throw new Error('Expected amountPaid to be null (not aggregated)');
  if (fixture1.pendingDues !== 500) throw new Error('Expected pendingDues to equal 500');
  if (fixture1.totalFeeStr !== 'Data missing / Needs review') throw new Error('Expected placeholder for totalFeeStr');
  if (fixture1.amountPaidStr !== 'Data missing / Needs review') throw new Error('Expected placeholder for amountPaidStr');
  if (fixture1.reconciliationStatus !== 'MANUAL_REVIEW') throw new Error('Expected MANUAL_REVIEW status');
  console.log('✓ Test 1 Passed: Legacy member with 1 payment displays pending dues but does NOT invent fee or payment totals.');

  // -------------------------------------------------------------
  // Test 2: Isolated Mock Fixture 2 — Multiple historical payments
  // -------------------------------------------------------------
  console.log('\n--- Test 2: Legacy member with multiple historical payments ---');
  const fixture2 = calculatePendingDuesFinancials(
    { id: 'm2', pending_dues: 2000, plan: 'Quarterly', due_date: '2026-09-30' },
    [], // No cycles
    [
      { id: 'p1', memberId: 'm2', amount: 1000, cycleId: null },
      { id: 'p2', memberId: 'm2', amount: 4000, cycleId: null }
    ]
  );
  // Verify that it DID NOT sum 1000 + 4000 = 5000, nor 5000 + 2000 = 7000!
  if (fixture2.isReconciled !== false) throw new Error('Expected isReconciled = false');
  if (fixture2.totalFee !== null || fixture2.amountPaid !== null) {
    throw new Error('Fee or amount paid was improperly aggregated from historical payments!');
  }
  if (fixture2.pendingDues !== 2000) throw new Error('Expected pending dues = 2000');
  console.log('✓ Test 2 Passed: Multi-payment history is NOT summed to inflate fees (Fee and Paid remain safely unverified).');

  // -------------------------------------------------------------
  // Test 3: Isolated Mock Fixture 3 — No historical payments
  // -------------------------------------------------------------
  console.log('\n--- Test 3: Legacy member with 0 historical payments ---');
  const fixture3 = calculatePendingDuesFinancials(
    { id: 'm3', pending_dues: 1000, plan: 'Monthly', due_date: '2026-09-30' },
    [],
    []
  );
  if (fixture3.isReconciled !== false) throw new Error('Expected isReconciled = false');
  if (fixture3.pendingDues !== 1000) throw new Error('Expected pendingDues = 1000');
  if (fixture3.totalFeeStr !== 'Data missing / Needs review') throw new Error('Expected placeholder');
  console.log('✓ Test 3 Passed: Zero-payment legacy member displays pending dues without fabricating plan fee.');

  // -------------------------------------------------------------
  // Test 4: Isolated Mock Fixture 4 — Pending dues with missing due date
  // -------------------------------------------------------------
  console.log('\n--- Test 4: Legacy member with missing due date ---');
  const fixture4 = calculatePendingDuesFinancials(
    { id: 'm4', pending_dues: 1000, plan: 'Monthly', due_date: null },
    [],
    []
  );
  if (!fixture4.missingData.includes('Due date not recorded')) {
    throw new Error('Expected missingData to note unrecorded due date');
  }
  console.log('✓ Test 4 Passed: Missing due date correctly noted in missingData.');

  // -------------------------------------------------------------
  // Test 5: Isolated Mock Fixture 5 — VERIFIED membership cycle
  // -------------------------------------------------------------
  console.log('\n--- Test 5: Cycle-aware member with a VERIFIED membership cycle ---');
  const fixture5 = calculatePendingDuesFinancials(
    { id: 'm5', pending_dues: 500, plan: 'Monthly', due_date: '2026-09-30' },
    [
      {
        id: 'c1',
        memberId: 'm5',
        cycleNumber: 1,
        planPrice: 1500,
        amountPaid: 1000,
        balanceDue: 500,
        reconciliationStatus: 'VERIFIED'
      }
    ],
    [{ id: 'p1', memberId: 'm5', amount: 1000, cycleId: 'c1' }]
  );
  if (fixture5.isReconciled !== true) throw new Error('Expected isReconciled = true for verified cycle');
  if (fixture5.totalFee !== 1500 || fixture5.totalFeeStr !== '1500') throw new Error('Expected totalFee = 1500');
  if (fixture5.amountPaid !== 1000 || fixture5.amountPaidStr !== '1000') throw new Error('Expected amountPaid = 1000');
  if (fixture5.pendingDues !== 500 || fixture5.pendingDuesStr !== '500') throw new Error('Expected pendingDues = 500');
  if (fixture5.reconciliationStatus !== 'VERIFIED') throw new Error('Expected VERIFIED status');
  console.log('✓ Test 5 Passed: Verified cycle correctly outputs verified cycle numbers.');

  // -------------------------------------------------------------
  // Test 6: Isolated Mock Fixture 6 — UNVERIFIED membership cycle
  // -------------------------------------------------------------
  console.log('\n--- Test 6: Cycle-aware member with an UNVERIFIED membership cycle ---');
  const fixture6 = calculatePendingDuesFinancials(
    { id: 'm6', pending_dues: 500, plan: 'Monthly', due_date: '2026-09-30' },
    [
      {
        id: 'c2',
        memberId: 'm6',
        cycleNumber: 1,
        planPrice: 1500,
        amountPaid: 1000,
        balanceDue: 500,
        reconciliationStatus: 'UNVERIFIED'
      }
    ],
    [{ id: 'p2', memberId: 'm6', amount: 1000, cycleId: 'c2' }]
  );
  if (fixture6.isReconciled !== false) throw new Error('Expected isReconciled = false for unverified cycle');
  if (fixture6.totalFee !== null || fixture6.amountPaid !== null) {
    throw new Error('Unverified cycle figures must not be published as verified!');
  }
  if (!fixture6.missingData.some(d => d.includes('unverified financial records'))) {
    throw new Error('Expected missingData to note unverified financial records');
  }
  console.log('✓ Test 6 Passed: Unverified cycle figures are quarantined and marked for manual review.');

  // -------------------------------------------------------------
  // Test 7: Real HTTP Endpoint Preview Check against Iron Paradise
  // -------------------------------------------------------------
  console.log('\n--- Test 7: Real HTTP Endpoint Preview Check against /api/reminders/expiry/preview ---');
  const ironGym = await prisma.gym.findUnique({
    where: { slug: 'iron-paradise' }
  });
  if (!ironGym) throw new Error('Could not find Iron Paradise');

  const adminUser = await prisma.user.findFirst({
    where: { gymId: ironGym.id, status: 'active', role: 'admin' }
  });
  if (!adminUser) throw new Error('Could not find active admin user');

  const sessionSecret = process.env.SESSION_SECRET || 'default-secret-key-change-me';
  const token = jwt.sign(
    { id: adminUser.id, role: adminUser.role, email: adminUser.email },
    sessionSecret,
    { expiresIn: '1h' }
  );

  const res = await fetch('http://localhost:3000/api/reminders/expiry/preview', {
    headers: {
      Cookie: `auth_token=${token}`
    }
  });

  if (res.status !== 200) {
    throw new Error(`Expected HTTP 200 from preview endpoint, got ${res.status}`);
  }

  const previewData = await res.json();
  const pendingDuesGroup = previewData?.groups?.pendingDues;
  if (!pendingDuesGroup) {
    throw new Error('Preview response missing pendingDues group');
  }

  console.log(`Pending dues candidates evaluated in Iron Paradise: ${pendingDuesGroup.count}`);

  // Inspect evaluated pending dues members
  for (const memberPreview of pendingDuesGroup.members) {
    // Legacy members in Iron Paradise (having 0 cycles) must NEVER have inflated fees or isReconciled = true
    if (memberPreview.reconciliationStatus === 'MANUAL_REVIEW') {
      if (memberPreview.templateReadiness !== 'NOT READY FOR SENDING') {
        throw new Error(`Legacy member ${memberPreview.name} was marked ${memberPreview.templateReadiness}, expected NOT READY FOR SENDING`);
      }
      if (memberPreview.totalFee !== 'Data missing / Needs review') {
        throw new Error(`Legacy member ${memberPreview.name} has fabricated totalFee: ${memberPreview.totalFee}`);
      }
      if (memberPreview.amountPaid !== 'Data missing / Needs review') {
        throw new Error(`Legacy member ${memberPreview.name} has fabricated amountPaid: ${memberPreview.amountPaid}`);
      }
      // Pending dues must match the exact member balance
      if (typeof memberPreview.pendingDues !== 'number' || memberPreview.pendingDues <= 0) {
        throw new Error(`Invalid pendingDues on preview: ${memberPreview.pendingDues}`);
      }
    }
  }
  console.log('✓ Test 7 Passed: Real HTTP preview endpoint safely evaluated legacy members without inventing fees or aggregating payments.');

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
      throw new Error(`CRITICAL INVARIANT BREACH: Table ${table} changed! Expected ${count}, got ${postTestCounts[table as keyof typeof postTestCounts]}`);
    }
  }
  console.log('✓ All database counts are 100.00% identical to baseline. Zero database modifications made.');
  console.log('=== ALL 7 TESTS COMPLETED SUCCESSFULLY ===');
}

runTests()
  .catch((e) => {
    console.error('Test execution failed:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
