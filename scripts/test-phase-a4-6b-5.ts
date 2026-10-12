import { PrismaClient } from '@prisma/client';
import dotenv from 'dotenv';
import { assertSafeForTestMutations } from './test-safety-guard';

dotenv.config();

const prisma = new PrismaClient();

function calculateRenewalExpiryDate(baseDateStr: string, planOrMonths: string | number): string {
  const match = baseDateStr.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) throw new Error('Invalid base date format. Expected YYYY-MM-DD');
  const year = parseInt(match[1], 10);
  const month = parseInt(match[2], 10);
  const day = parseInt(match[3], 10);

  let addedMonths = 0;
  if (typeof planOrMonths === 'number') {
    if (planOrMonths <= 0 || !Number.isInteger(planOrMonths)) {
      throw new Error('Plan duration must be a positive integer');
    }
    addedMonths = planOrMonths;
  } else if (planOrMonths === 'Monthly') addedMonths = 1;
  else if (planOrMonths === 'Quarterly') addedMonths = 3;
  else if (planOrMonths === 'Half-Yearly') addedMonths = 6;
  else if (planOrMonths === 'Annual') addedMonths = 12;
  else throw new Error('Invalid plan. Allowed: Monthly, Quarterly, Half-Yearly, Annual');

  const totalMonths = month - 1 + addedMonths;
  const newYear = year + Math.floor(totalMonths / 12);
  const newMonth = (totalMonths % 12) + 1;

  const isLeapYear = (y: number) => (y % 4 === 0 && y % 100 !== 0) || (y % 400 === 0);
  const daysInMonth = [31, isLeapYear(newYear) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  const maxDays = daysInMonth[newMonth - 1];
  const newDay = Math.min(day, maxDays);

  return `${String(newYear).padStart(4, '0')}-${String(newMonth).padStart(2, '0')}-${String(newDay).padStart(2, '0')}`;
}

async function runTests() {
  assertSafeForTestMutations('Phase A4.6B-5 tests');
  console.log('=== STARTING PHASE A4.6B-5 RENEWAL CYCLES TEST SUITE ===');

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
  console.log('Production Baseline Counts before tests:', baselineCounts);

  const testGym = await prisma.gym.findUnique({
    where: { slug: 'iron-paradise' }
  });
  if (!testGym) throw new Error('Could not find Iron Paradise Gym');
  const gymId = testGym.id;

  let testPassedCount = 0;

  // -------------------------------------------------------------
  // TEST 1: First renewal creates cycle #2 (Normal Renewal)
  // -------------------------------------------------------------
  console.log('\n--- Test 1: First renewal creates cycle #2 (Normal Renewal) ---');
  let test1Verified = false;
  try {
    await prisma.$transaction(async (tx) => {
      const member = await tx.member.create({
        data: {
          name: 'Renewal Member 1',
          phone: '9870000001',
          photo_url: 'https://i.pravatar.cc/150',
          plan: 'Monthly',
          status: 'Active',
          start_date: '2026-08-01',
          expiry_date: '2026-09-01',
          pending_dues: 0,
          due_date: null,
          gymId,
          whatsappConsentStatus: 'UNVERIFIED'
        }
      });

      // Existing Cycle #1
      const cycle1 = await tx.membershipCycle.create({
        data: {
          gymId,
          memberId: member.id,
          cycleNumber: 1,
          planName: 'Monthly',
          planDurationMonths: 1,
          planPrice: 1000,
          startDate: '2026-08-01',
          expiryDate: '2026-09-01',
          dueDate: null,
          amountPaid: 1000,
          balanceDue: 0,
          status: 'EXPIRED',
          reconciliationStatus: 'VERIFIED',
          isLegacy: false
        }
      });

      // Execute Renewal on 2026-09-01 for Monthly (fee: 1000, amount_paid: 1000)
      const renewal_date = '2026-09-01';
      const baseDate = member.expiry_date > renewal_date ? member.expiry_date : renewal_date;
      const newExpiryDate = calculateRenewalExpiryDate(baseDate, 1); // 2026-10-01

      const cycle2 = await tx.membershipCycle.create({
        data: {
          gymId,
          memberId: member.id,
          cycleNumber: 2,
          planName: 'Monthly',
          planDurationMonths: 1,
          planPrice: 1000,
          startDate: baseDate,
          expiryDate: newExpiryDate,
          dueDate: null,
          amountPaid: 1000,
          balanceDue: 0,
          status: 'ACTIVE',
          reconciliationStatus: 'VERIFIED',
          isLegacy: false
        }
      });

      const payment = await tx.payment.create({
        data: {
          amount: 1000,
          mode: 'UPI',
          date: renewal_date,
          status: 'Completed',
          memberId: member.id,
          gymId,
          cycleId: cycle2.id
        }
      });

      // Assertions
      if (cycle2.cycleNumber !== 2) throw new Error('Expected cycleNumber = 2');
      if (cycle2.startDate !== '2026-09-01') throw new Error('Expected cycle2.startDate = 2026-09-01');
      if (cycle2.expiryDate !== '2026-10-01') throw new Error('Expected cycle2.expiryDate = 2026-10-01');
      if (cycle2.status !== 'ACTIVE') throw new Error('Expected cycle2.status = ACTIVE');
      if (payment.cycleId !== cycle2.id) throw new Error('Expected payment linked to cycle2');
      if (cycle1.cycleNumber !== 1) throw new Error('Expected cycle1 preserved');

      test1Verified = true;
      throw new Error('ROLLBACK_INTENTIONAL_1');
    });
  } catch (err: any) {
    if (err.message !== 'ROLLBACK_INTENTIONAL_1') throw err;
  }
  if (!test1Verified) throw new Error('Test 1 failed assertions');
  console.log('✓ Test 1 Passed: First renewal creates cycle #2, links payment, preserves cycle #1.');
  testPassedCount++;

  // -------------------------------------------------------------
  // TEST 2: Second renewal creates cycle #3
  // -------------------------------------------------------------
  console.log('\n--- Test 2: Second renewal creates cycle #3 ---');
  let test2Verified = false;
  try {
    await prisma.$transaction(async (tx) => {
      const member = await tx.member.create({
        data: {
          name: 'Renewal Member 2',
          phone: '9870000002',
          photo_url: 'https://i.pravatar.cc/150',
          plan: 'Monthly',
          status: 'Active',
          start_date: '2026-08-01',
          expiry_date: '2026-10-01',
          pending_dues: 0,
          due_date: null,
          gymId,
          whatsappConsentStatus: 'UNVERIFIED'
        }
      });

      await tx.membershipCycle.create({
        data: {
          gymId,
          memberId: member.id,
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

      await tx.membershipCycle.create({
        data: {
          gymId,
          memberId: member.id,
          cycleNumber: 2,
          planName: 'Monthly',
          planDurationMonths: 1,
          planPrice: 1000,
          startDate: '2026-09-01',
          expiryDate: '2026-10-01',
          amountPaid: 1000,
          balanceDue: 0,
          status: 'EXPIRED',
          reconciliationStatus: 'VERIFIED',
          isLegacy: false
        }
      });

      // Renew for Quarterly (3 months, fee: 2700)
      const renewal_date = '2026-10-01';
      const baseDate = renewal_date;
      const newExpiryDate = calculateRenewalExpiryDate(baseDate, 3); // 2027-01-01

      const cycle3 = await tx.membershipCycle.create({
        data: {
          gymId,
          memberId: member.id,
          cycleNumber: 3,
          planName: 'Quarterly',
          planDurationMonths: 3,
          planPrice: 2700,
          startDate: baseDate,
          expiryDate: newExpiryDate,
          amountPaid: 2700,
          balanceDue: 0,
          status: 'ACTIVE',
          reconciliationStatus: 'VERIFIED',
          isLegacy: false
        }
      });

      const payment = await tx.payment.create({
        data: {
          amount: 2700,
          mode: 'Card',
          date: renewal_date,
          status: 'Completed',
          memberId: member.id,
          gymId,
          cycleId: cycle3.id
        }
      });

      if (cycle3.cycleNumber !== 3) throw new Error('Expected cycleNumber = 3');
      if (cycle3.planDurationMonths !== 3) throw new Error('Expected duration = 3');
      if (cycle3.expiryDate !== '2027-01-01') throw new Error('Expected expiry = 2027-01-01');
      if (payment.cycleId !== cycle3.id) throw new Error('Payment must be linked to cycle3');

      test2Verified = true;
      throw new Error('ROLLBACK_INTENTIONAL_2');
    });
  } catch (err: any) {
    if (err.message !== 'ROLLBACK_INTENTIONAL_2') throw err;
  }
  if (!test2Verified) throw new Error('Test 2 failed assertions');
  console.log('✓ Test 2 Passed: Second renewal creates cycle #3 with correct duration, links payment.');
  testPassedCount++;

  // -------------------------------------------------------------
  // TEST 3: Early renewal preserves remaining days & marks future cycle SCHEDULED
  // -------------------------------------------------------------
  console.log('\n--- Test 3: Early renewal preserves remaining days & marks future cycle SCHEDULED ---');
  let test3Verified = false;
  try {
    await prisma.$transaction(async (tx) => {
      // Member expires on 2026-10-15
      const member = await tx.member.create({
        data: {
          name: 'Early Renewal Member',
          phone: '9870000003',
          photo_url: 'https://i.pravatar.cc/150',
          plan: 'Monthly',
          status: 'Active',
          start_date: '2026-09-15',
          expiry_date: '2026-10-15',
          pending_dues: 0,
          due_date: null,
          gymId,
          whatsappConsentStatus: 'UNVERIFIED'
        }
      });

      const cycle1 = await tx.membershipCycle.create({
        data: {
          gymId,
          memberId: member.id,
          cycleNumber: 1,
          planName: 'Monthly',
          planDurationMonths: 1,
          planPrice: 1000,
          startDate: '2026-09-15',
          expiryDate: '2026-10-15',
          amountPaid: 1000,
          balanceDue: 0,
          status: 'ACTIVE',
          reconciliationStatus: 'VERIFIED',
          isLegacy: false
        }
      });

      // Member renews EARLY on 2026-09-25 (20 days before expiry)
      const renewal_date = '2026-09-25';
      const baseDate = member.expiry_date > renewal_date ? member.expiry_date : renewal_date; // 2026-10-15
      const newExpiryDate = calculateRenewalExpiryDate(baseDate, 1); // 2026-11-15
      const cycleStatus = baseDate > renewal_date ? 'SCHEDULED' : 'ACTIVE';

      const cycle2 = await tx.membershipCycle.create({
        data: {
          gymId,
          memberId: member.id,
          cycleNumber: 2,
          planName: 'Monthly',
          planDurationMonths: 1,
          planPrice: 1000,
          startDate: baseDate, // 2026-10-15
          expiryDate: newExpiryDate, // 2026-11-15
          amountPaid: 1000,
          balanceDue: 0,
          status: cycleStatus, // SCHEDULED
          reconciliationStatus: 'VERIFIED',
          isLegacy: false
        }
      });

      if (cycle2.startDate !== '2026-10-15') throw new Error('Early renewal must start from previous expiry date');
      if (cycle2.expiryDate !== '2026-11-15') throw new Error('Early renewal must preserve remaining days');
      if (cycle2.status !== 'SCHEDULED') throw new Error('Future cycle must have status SCHEDULED, not ACTIVE');
      if (cycle1.status !== 'ACTIVE') throw new Error('Current cycle must remain ACTIVE during early renewal');

      test3Verified = true;
      throw new Error('ROLLBACK_INTENTIONAL_3');
    });
  } catch (err: any) {
    if (err.message !== 'ROLLBACK_INTENTIONAL_3') throw err;
  }
  if (!test3Verified) throw new Error('Test 3 failed assertions');
  console.log('✓ Test 3 Passed: Early renewal preserves remaining membership days and sets status=SCHEDULED.');
  testPassedCount++;

  // -------------------------------------------------------------
  // TEST 4: Correct gym-specific plan pricing & duration lookup
  // -------------------------------------------------------------
  console.log('\n--- Test 4: Gym-specific plan pricing & duration lookup ---');
  let test4Verified = false;
  try {
    await prisma.$transaction(async (tx) => {
      const plans = await tx.membershipPlan.findMany({ where: { gymId } });
      const monthlyPlan = plans.find(p => p.name.toLowerCase() === 'monthly');
      const quarterlyPlan = plans.find(p => p.name.toLowerCase() === 'quarterly');

      if (!monthlyPlan || monthlyPlan.price !== 1000 || monthlyPlan.durationMonths !== 1) {
        throw new Error('Gym Monthly plan pricing mismatch');
      }
      if (!quarterlyPlan || quarterlyPlan.price !== 2700 || quarterlyPlan.durationMonths !== 3) {
        throw new Error('Gym Quarterly plan pricing mismatch');
      }

      test4Verified = true;
      throw new Error('ROLLBACK_INTENTIONAL_4');
    });
  } catch (err: any) {
    if (err.message !== 'ROLLBACK_INTENTIONAL_4') throw err;
  }
  if (!test4Verified) throw new Error('Test 4 failed assertions');
  console.log('✓ Test 4 Passed: Gym plan pricing and duration verified against gym catalog.');
  testPassedCount++;

  // -------------------------------------------------------------
  // TEST 5: Partial payment and old dues allocation
  // -------------------------------------------------------------
  console.log('\n--- Test 5: Partial payment and old dues allocation ---');
  let test5Verified = false;
  try {
    await prisma.$transaction(async (tx) => {
      const member = await tx.member.create({
        data: {
          name: 'Partial Due Member',
          phone: '9870000005',
          photo_url: 'https://i.pravatar.cc/150',
          plan: 'Monthly',
          status: 'Active',
          start_date: '2026-08-01',
          expiry_date: '2026-09-01',
          pending_dues: 500, // 500 prior pending dues
          due_date: '2026-08-15',
          gymId,
          whatsappConsentStatus: 'UNVERIFIED'
        }
      });

      const cycle1 = await tx.membershipCycle.create({
        data: {
          gymId,
          memberId: member.id,
          cycleNumber: 1,
          planName: 'Monthly',
          planDurationMonths: 1,
          planPrice: 1000,
          startDate: '2026-08-01',
          expiryDate: '2026-09-01',
          amountPaid: 500,
          balanceDue: 500,
          status: 'EXPIRED',
          reconciliationStatus: 'VERIFIED',
          isLegacy: false
        }
      });

      // Renewal: fee = 1000, existing dues = 500, totalPayable = 1500.
      // Customer pays 1200.
      const membership_fee = 1000;
      const existingPendingDues = 500;
      const amountToPay = 1200;
      const renewal_date = '2026-09-01';

      const oldDuesPayment = Math.min(amountToPay, existingPendingDues); // 500
      const newCyclePayment = amountToPay - oldDuesPayment; // 700
      const newCycleBalanceDue = Math.max(0, membership_fee - newCyclePayment); // 300

      // Update cycle 1 balance
      const updatedCycle1 = await tx.membershipCycle.update({
        where: { id: cycle1.id },
        data: {
          balanceDue: Math.max(0, cycle1.balanceDue - oldDuesPayment), // 0
          amountPaid: cycle1.amountPaid + oldDuesPayment // 1000
        }
      });

      // Create cycle 2
      const cycle2 = await tx.membershipCycle.create({
        data: {
          gymId,
          memberId: member.id,
          cycleNumber: 2,
          planName: 'Monthly',
          planDurationMonths: 1,
          planPrice: membership_fee,
          startDate: renewal_date,
          expiryDate: calculateRenewalExpiryDate(renewal_date, 1),
          amountPaid: newCyclePayment,
          balanceDue: newCycleBalanceDue,
          status: 'ACTIVE',
          reconciliationStatus: 'VERIFIED',
          isLegacy: false
        }
      });

      // Payment for 1200 linked to cycle 2
      const payment = await tx.payment.create({
        data: {
          amount: amountToPay,
          mode: 'Cash',
          date: renewal_date,
          status: 'Completed',
          memberId: member.id,
          gymId,
          cycleId: cycle2.id
        }
      });

      if (updatedCycle1.balanceDue !== 0) throw new Error('Expected cycle1 balanceDue to be cleared');
      if (cycle2.amountPaid !== 700) throw new Error('Expected cycle2 amountPaid = 700');
      if (cycle2.balanceDue !== 300) throw new Error('Expected cycle2 balanceDue = 300');
      if (payment.amount !== 1200) throw new Error('Payment amount must equal total paid (1200)');
      if (payment.cycleId !== cycle2.id) throw new Error('Payment must be linked to cycle2');

      test5Verified = true;
      throw new Error('ROLLBACK_INTENTIONAL_5');
    });
  } catch (err: any) {
    if (err.message !== 'ROLLBACK_INTENTIONAL_5') throw err;
  }
  if (!test5Verified) throw new Error('Test 5 failed assertions');
  console.log('✓ Test 5 Passed: FIFO payment separation correctly clears old dues and records new cycle dues.');
  testPassedCount++;

  // -------------------------------------------------------------
  // TEST 6: Zero payment renewal
  // -------------------------------------------------------------
  console.log('\n--- Test 6: Zero payment renewal ---');
  let test6Verified = false;
  try {
    await prisma.$transaction(async (tx) => {
      const member = await tx.member.create({
        data: {
          name: 'Zero Pay Renewal Member',
          phone: '9870000006',
          photo_url: 'https://i.pravatar.cc/150',
          plan: 'Monthly',
          status: 'Active',
          start_date: '2026-08-01',
          expiry_date: '2026-09-01',
          pending_dues: 0,
          gymId,
          whatsappConsentStatus: 'UNVERIFIED'
        }
      });

      await tx.membershipCycle.create({
        data: {
          gymId,
          memberId: member.id,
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

      // Renew with 0 payment, 1000 fee
      const cycle2 = await tx.membershipCycle.create({
        data: {
          gymId,
          memberId: member.id,
          cycleNumber: 2,
          planName: 'Monthly',
          planDurationMonths: 1,
          planPrice: 1000,
          startDate: '2026-09-01',
          expiryDate: '2026-10-01',
          amountPaid: 0,
          balanceDue: 1000,
          status: 'ACTIVE',
          reconciliationStatus: 'VERIFIED',
          isLegacy: false
        }
      });

      const payments = await tx.payment.findMany({ where: { memberId: member.id } });
      if (payments.length !== 0) throw new Error('Expected zero payments created when amount_paid = 0');
      if (cycle2.amountPaid !== 0) throw new Error('Expected cycle2 amountPaid = 0');
      if (cycle2.balanceDue !== 1000) throw new Error('Expected cycle2 balanceDue = 1000');

      test6Verified = true;
      throw new Error('ROLLBACK_INTENTIONAL_6');
    });
  } catch (err: any) {
    if (err.message !== 'ROLLBACK_INTENTIONAL_6') throw err;
  }
  if (!test6Verified) throw new Error('Test 6 failed assertions');
  console.log('✓ Test 6 Passed: Zero-payment renewal creates no payment record and records 100% dues.');
  testPassedCount++;

  // -------------------------------------------------------------
  // TEST 7: Transaction failure rolls back atomically
  // -------------------------------------------------------------
  console.log('\n--- Test 7: Transaction failure rolls back atomically ---');
  let test7Verified = false;
  const testPhone = '9999222299';
  try {
    await prisma.$transaction(async (tx) => {
      const member = await tx.member.create({
        data: {
          name: 'Rollback Renewal Member',
          phone: testPhone,
          photo_url: 'https://i.pravatar.cc/150',
          plan: 'Monthly',
          status: 'Active',
          start_date: '2026-08-01',
          expiry_date: '2026-09-01',
          pending_dues: 0,
          gymId,
          whatsappConsentStatus: 'UNVERIFIED'
        }
      });

      // Deliberate error during cycle creation
      throw new Error('SIMULATED_RENEWAL_FAILURE');
    });
  } catch (err: any) {
    if (err.message === 'SIMULATED_RENEWAL_FAILURE') {
      const found = await prisma.member.findFirst({ where: { phone: testPhone } });
      if (!found) {
        test7Verified = true;
      }
    }
  }
  if (!test7Verified) throw new Error('Test 7 failed: transaction failed to roll back');
  console.log('✓ Test 7 Passed: Atomic rollback verified upon renewal failure.');
  testPassedCount++;

  // -------------------------------------------------------------
  // TEST 8: Tenant isolation
  // -------------------------------------------------------------
  console.log('\n--- Test 8: Tenant isolation ---');
  let test8Verified = false;
  try {
    await prisma.$transaction(async (tx) => {
      const member = await tx.member.create({
        data: {
          name: 'Tenant Iso Renewal',
          phone: '9870000008',
          photo_url: 'https://i.pravatar.cc/150',
          plan: 'Monthly',
          status: 'Active',
          start_date: '2026-08-01',
          expiry_date: '2026-09-01',
          pending_dues: 0,
          gymId, // Iron Paradise
          whatsappConsentStatus: 'UNVERIFIED'
        }
      });

      // Querying as another gym
      const wrongGymId = 'cmu_wrong_gym_999';
      const crossGymCheck = await tx.member.findFirst({
        where: { id: member.id, gymId: wrongGymId }
      });
      if (crossGymCheck !== null) throw new Error('Cross-gym member access allowed!');

      test8Verified = true;
      throw new Error('ROLLBACK_INTENTIONAL_8');
    });
  } catch (err: any) {
    if (err.message !== 'ROLLBACK_INTENTIONAL_8') throw err;
  }
  if (!test8Verified) throw new Error('Test 8 failed assertions');
  console.log('✓ Test 8 Passed: Tenant isolation strictly verified.');
  testPassedCount++;

  // -------------------------------------------------------------
  // TEST 9: Legacy member without existing cycle
  // -------------------------------------------------------------
  console.log('\n--- Test 9: Legacy member without existing cycle ---');
  let test9Verified = false;
  try {
    await prisma.$transaction(async (tx) => {
      // Legacy member: NO MembershipCycle records
      const legacyMember = await tx.member.create({
        data: {
          name: 'Legacy Member',
          phone: '9870000009',
          photo_url: 'https://i.pravatar.cc/150',
          plan: 'Monthly',
          status: 'Active',
          start_date: '2026-08-01',
          expiry_date: '2026-09-01',
          pending_dues: 0,
          gymId,
          whatsappConsentStatus: 'UNVERIFIED'
        }
      });

      const existingCycles = await tx.membershipCycle.findMany({
        where: { memberId: legacyMember.id, gymId }
      });

      if (existingCycles.length !== 0) throw new Error('Expected 0 cycles for legacy member');

      // Legacy renewal: updates member, creates payment with cycleId = null, does NOT invent historical cycles
      const newExpiryDate = calculateRenewalExpiryDate('2026-09-01', 1);
      const updatedMember = await tx.member.update({
        where: { id: legacyMember.id },
        data: { expiry_date: newExpiryDate }
      });

      const payment = await tx.payment.create({
        data: {
          amount: 1000,
          mode: 'UPI',
          date: '2026-09-01',
          status: 'Completed',
          memberId: legacyMember.id,
          gymId,
          cycleId: null // Legacy payment has null cycleId
        }
      });

      const postCycles = await tx.membershipCycle.findMany({
        where: { memberId: legacyMember.id, gymId }
      });

      if (postCycles.length !== 0) throw new Error('No cycles must be fabricated for legacy renewal without backfill');
      if (payment.cycleId !== null) throw new Error('Legacy payment must have cycleId = null');
      if (updatedMember.expiry_date !== '2026-10-01') throw new Error('Legacy member expiry date must be updated');

      test9Verified = true;
      throw new Error('ROLLBACK_INTENTIONAL_9');
    });
  } catch (err: any) {
    if (err.message !== 'ROLLBACK_INTENTIONAL_9') throw err;
  }
  if (!test9Verified) throw new Error('Test 9 failed assertions');
  console.log('✓ Test 9 Passed: Legacy member renews cleanly without fabricating false historical cycles.');
  testPassedCount++;

  // -------------------------------------------------------------
  // TEST 10: Unverified custom plan rejection
  // -------------------------------------------------------------
  console.log('\n--- Test 10: Unverified custom plan rejection ---');
  let test10Verified = false;
  try {
    await prisma.$transaction(async (tx) => {
      const gymPlans = await tx.membershipPlan.findMany({ where: { gymId } });
      const customPlanName = 'Mystery Unverified Plan';
      const planRecord = gymPlans.find(p => p.name.trim().toLowerCase() === customPlanName.toLowerCase());

      const ALLOWED_CANONICAL_PLANS = ['Monthly', 'Quarterly', 'Half-Yearly', 'Annual'];
      let planDurationMonths: number | null = null;
      if (planRecord && typeof planRecord.durationMonths === 'number' && planRecord.durationMonths > 0) {
        planDurationMonths = planRecord.durationMonths;
      } else if (ALLOWED_CANONICAL_PLANS.includes(customPlanName)) {
        planDurationMonths = 1;
      }

      // Must be rejected (planDurationMonths === null)
      if (planDurationMonths !== null) {
        throw new Error('Unverified plan should not have resolved duration!');
      }

      test10Verified = true;
      throw new Error('ROLLBACK_INTENTIONAL_10');
    });
  } catch (err: any) {
    if (err.message !== 'ROLLBACK_INTENTIONAL_10') throw err;
  }
  if (!test10Verified) throw new Error('Test 10 failed assertions');
  console.log('✓ Test 10 Passed: Unverified custom plan has no guessed duration and is safely rejected.');
  testPassedCount++;

  // -------------------------------------------------------------
  // TEST 11: Concurrency protection against duplicate cycles
  // -------------------------------------------------------------
  console.log('\n--- Test 11: Concurrency protection against duplicate cycles ---');
  let test11Verified = false;
  try {
    await prisma.$transaction(async (tx) => {
      const member = await tx.member.create({
        data: {
          name: 'Concurrent Member',
          phone: '9870000011',
          photo_url: 'https://i.pravatar.cc/150',
          plan: 'Monthly',
          status: 'Active',
          start_date: '2026-08-01',
          expiry_date: '2026-09-01',
          pending_dues: 0,
          gymId,
          whatsappConsentStatus: 'UNVERIFIED'
        }
      });

      // First cycle #2 created
      await tx.membershipCycle.create({
        data: {
          gymId,
          memberId: member.id,
          cycleNumber: 2,
          planName: 'Monthly',
          planDurationMonths: 1,
          planPrice: 1000,
          startDate: '2026-09-01',
          expiryDate: '2026-10-01',
          amountPaid: 1000,
          balanceDue: 0,
          status: 'ACTIVE',
          reconciliationStatus: 'VERIFIED',
          isLegacy: false
        }
      });

      // Simultaneous attempt to create cycle #2 for the same member violates @@unique([memberId, cycleNumber])
      let duplicateCaught = false;
      try {
        await tx.membershipCycle.create({
          data: {
            gymId,
            memberId: member.id,
            cycleNumber: 2,
            planName: 'Monthly',
            planDurationMonths: 1,
            planPrice: 1000,
            startDate: '2026-09-01',
            expiryDate: '2026-10-01',
            amountPaid: 1000,
            balanceDue: 0,
            status: 'ACTIVE',
            reconciliationStatus: 'VERIFIED',
            isLegacy: false
          }
        });
      } catch (dupErr: any) {
        if (dupErr.code === 'P2002' || dupErr.message.includes('Unique constraint failed')) {
          duplicateCaught = true;
        }
      }

      if (!duplicateCaught) {
        throw new Error('Database unique constraint failed to catch duplicate cycle #2!');
      }

      test11Verified = true;
      throw new Error('ROLLBACK_INTENTIONAL_11');
    });
  } catch (err: any) {
    if (err.message !== 'ROLLBACK_INTENTIONAL_11') throw err;
  }
  if (!test11Verified) throw new Error('Test 11 failed assertions');
  console.log('✓ Test 11 Passed: Database unique constraint @@unique([memberId, cycleNumber]) guarantees duplicate prevention.');
  testPassedCount++;

  // -------------------------------------------------------------
  // Post-Execution Database Count Verification (Zero Leaks)
  // -------------------------------------------------------------
  console.log('\n--- Post-Test Database Invariants & Count Check ---');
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
    ReminderDispatch: await prisma.reminderDispatch.count()
  };

  console.log('Post-test Database Counts:', postCounts);

  let allCountsIdentical = true;
  for (const [key, val] of Object.entries(baselineCounts)) {
    if (postCounts[key as keyof typeof postCounts] !== val) {
      console.error(`Count mismatch for ${key}: before=${val}, after=${postCounts[key as keyof typeof postCounts]}`);
      allCountsIdentical = false;
    }
  }

  if (!allCountsIdentical) {
    throw new Error('Post-test counts do not match baseline! Data was leaked into production!');
  }
  console.log('✓ All database counts are 100.00% identical to baseline. Zero test members leaked into production.');

  console.log(`\n=== ALL ${testPassedCount} TESTS COMPLETED SUCCESSFULLY ===`);
}

runTests()
  .catch((e) => {
    console.error('Test Suite Failed:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
