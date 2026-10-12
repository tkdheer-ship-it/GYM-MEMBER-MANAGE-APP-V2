import { PrismaClient } from '@prisma/client';
import dotenv from 'dotenv';

dotenv.config({ override: true });

const prisma = new PrismaClient();

async function runAudit() {
  console.log('=== PHASE A4.6C-1: LEGACY MEMBERSHIP AUDIT (READ-ONLY) ===\n');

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
  console.log('✓ Development endpoint verified safely: ep-dry-boat-b30pk4b2\n');

  // 1. Fetch all members with their gym, payments, and cycles
  const members = await prisma.member.findMany({
    include: {
      gym: true,
      payments: {
        orderBy: { date: 'asc' }
      },
      membershipCycles: {
        orderBy: { cycleNumber: 'asc' }
      }
    }
  });

  const plans = await prisma.membershipPlan.findMany();
  const gyms = await prisma.gym.findMany();
  const allCycles = await prisma.membershipCycle.findMany();
  const allPayments = await prisma.payment.findMany();

  console.log(`Total Gyms: ${gyms.length}`);
  console.log(`Total Plans configured: ${plans.length}`);
  console.log(`Total Members: ${members.length}`);
  console.log(`Total Membership Cycles: ${allCycles.length}`);
  console.log(`Total Payments: ${allPayments.length}\n`);

  // Breakdown of members
  let noCyclesCount = 0;
  let hasCyclesCount = 0;
  let withPendingDuesCount = 0;
  let zeroPendingDuesCount = 0;

  // Incomplete billing data categories
  const incompleteBilling = {
    missingStartDate: [] as any[],
    missingExpiryDate: [] as any[],
    missingPlan: [] as any[],
    planNotMatchingGymPlans: [] as any[],
    duesWithoutDueDate: [] as any[],
    dueDateWithoutDues: [] as any[],
    negativeDues: [] as any[]
  };

  // Payment categorization
  const paymentStats = {
    zeroPayments: [] as any[],
    singlePayment: [] as any[],
    multiplePayments: [] as any[],
    ambiguousPayments: [] as any[]
  };

  for (const m of members) {
    if (m.membershipCycles.length === 0) {
      noCyclesCount++;
    } else {
      hasCyclesCount++;
    }

    if (m.pending_dues > 0) {
      withPendingDuesCount++;
    } else {
      zeroPendingDuesCount++;
    }

    // Check incomplete billing data
    if (!m.start_date || m.start_date.trim() === '') incompleteBilling.missingStartDate.push(m);
    if (!m.expiry_date || m.expiry_date.trim() === '') incompleteBilling.missingExpiryDate.push(m);
    if (!m.plan || m.plan.trim() === '') incompleteBilling.missingPlan.push(m);

    // Plan matching
    const gymPlans = plans.filter((p) => p.gymId === m.gymId);
    const matchedPlan = gymPlans.find(
      (p) => p.name.trim().toLowerCase() === (m.plan || '').trim().toLowerCase()
    );
    if (!matchedPlan) {
      incompleteBilling.planNotMatchingGymPlans.push({
        memberId: m.id,
        name: m.name,
        gym: m.gym.name,
        planName: m.plan,
        availableGymPlans: gymPlans.map((p) => p.name)
      });
    }

    if (m.pending_dues > 0 && !m.due_date) {
      incompleteBilling.duesWithoutDueDate.push(m);
    }
    if (m.pending_dues <= 0 && m.due_date) {
      incompleteBilling.dueDateWithoutDues.push(m);
    }
    if (m.pending_dues < 0) {
      incompleteBilling.negativeDues.push(m);
    }

    // Payment history distribution
    const pCount = m.payments.length;
    const totalPaid = m.payments.filter((p) => p.status === 'Completed').reduce((sum, p) => sum + p.amount, 0);

    if (pCount === 0) {
      paymentStats.zeroPayments.push(m);
    } else if (pCount === 1) {
      paymentStats.singlePayment.push(m);
    } else {
      paymentStats.multiplePayments.push(m);
    }

    // Ambiguity check:
    // If member has multiple payments, or payments that don't neatly align with matched plan price
    let isAmbiguous = false;
    let reason = '';
    if (pCount > 1) {
      isAmbiguous = true;
      reason = `${pCount} historical payments recorded without cycle foreign keys`;
    } else if (matchedPlan) {
      const expectedTotal = totalPaid + m.pending_dues;
      if (expectedTotal !== matchedPlan.price) {
        isAmbiguous = true;
        reason = `Payment (₹${totalPaid}) + Pending Dues (₹${m.pending_dues}) = ₹${expectedTotal} != Plan Price (₹${matchedPlan.price})`;
      }
    } else if (pCount === 0 && m.pending_dues === 0) {
      isAmbiguous = true;
      reason = 'Zero payments and zero pending dues recorded; initial membership fee unaccounted';
    }

    if (isAmbiguous) {
      paymentStats.ambiguousPayments.push({
        memberId: m.id,
        name: m.name,
        gym: m.gym.name,
        plan: m.plan,
        planPrice: matchedPlan ? matchedPlan.price : 'UNKNOWN',
        paymentsCount: pCount,
        totalPaid,
        pendingDues: m.pending_dues,
        reason
      });
    }
  }

  console.log('--- 1. MEMBERS & CYCLES SUMMARY ---');
  console.log(`Members with NO MembershipCycle records: ${noCyclesCount} (${((noCyclesCount / members.length) * 100).toFixed(1)}%)`);
  console.log(`Members WITH MembershipCycle records: ${hasCyclesCount} (${((hasCyclesCount / members.length) * 100).toFixed(1)}%)`);
  console.log(`Members with pending dues (> 0): ${withPendingDuesCount}`);
  console.log(`Members with zero pending dues (= 0): ${zeroPendingDuesCount}\n`);

  console.log('--- 2. INCOMPLETE / INCONSISTENT BILLING DATA ---');
  console.log(`Missing start_date: ${incompleteBilling.missingStartDate.length}`);
  console.log(`Missing expiry_date: ${incompleteBilling.missingExpiryDate.length}`);
  console.log(`Missing plan name: ${incompleteBilling.missingPlan.length}`);
  console.log(`Plan name does not match Gym plans catalog: ${incompleteBilling.planNotMatchingGymPlans.length}`);
  console.log(`Pending dues > 0 but due_date is NULL: ${incompleteBilling.duesWithoutDueDate.length}`);
  console.log(`Pending dues == 0 but due_date is populated: ${incompleteBilling.dueDateWithoutDues.length}`);
  console.log(`Negative pending dues: ${incompleteBilling.negativeDues.length}\n`);

  if (incompleteBilling.planNotMatchingGymPlans.length > 0) {
    console.log('Sample plan mismatches (first 5):');
    console.log(incompleteBilling.planNotMatchingGymPlans.slice(0, 5));
    console.log();
  }

  console.log('--- 3. HISTORICAL PAYMENT DISTRIBUTION ---');
  console.log(`Members with 0 payments: ${paymentStats.zeroPayments.length}`);
  console.log(`Members with exactly 1 payment: ${paymentStats.singlePayment.length}`);
  console.log(`Members with multiple (>1) payments: ${paymentStats.multiplePayments.length}`);
  console.log(`Members with ambiguous / unreconciled payments: ${paymentStats.ambiguousPayments.length}\n`);

  console.log('Sample ambiguous payment records (first 8):');
  console.log(paymentStats.ambiguousPayments.slice(0, 8));
}

runAudit()
  .catch((e) => {
    console.error('Audit failed:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
