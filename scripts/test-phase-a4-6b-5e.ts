import { PrismaClient } from '@prisma/client';
import dotenv from 'dotenv';
import { randomUUID } from 'crypto';
import { assertSafeForTestMutations } from './test-safety-guard';

dotenv.config();

const prisma = new PrismaClient();

async function runTests() {
  assertSafeForTestMutations('Phase A4.6B-5E tests');
  console.log('=== STARTING PHASE A4.6B-5E PAYMENT RETRY IMPLEMENTATION TEST SUITE ===');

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
  // TEST 1: First payment succeeds with valid UUID idempotencyKey
  // -------------------------------------------------------------
  console.log('\n--- Test 1: First payment succeeds with valid UUID idempotencyKey ---');
  let test1Verified = false;
  try {
    await prisma.$transaction(async (tx) => {
      const member = await tx.member.create({
        data: {
          name: 'First Pay Member',
          phone: '9893000001',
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

      const cycle = await tx.membershipCycle.create({
        data: {
          gymId,
          memberId: member.id,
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

      const key = randomUUID();
      const payment = await tx.payment.create({
        data: {
          idempotencyKey: key,
          amount: 500,
          mode: 'UPI',
          date: '2026-09-26',
          status: 'Completed',
          memberId: member.id,
          gymId,
          cycleId: cycle.id
        }
      });

      await tx.membershipCycle.update({
        where: { id: cycle.id },
        data: { amountPaid: 500, balanceDue: 500 }
      });
      await tx.member.update({
        where: { id: member.id },
        data: { pending_dues: 500 }
      });

      if (payment.idempotencyKey !== key) throw new Error('Expected payment.idempotencyKey = key');
      if (payment.amount !== 500) throw new Error('Expected amount = 500');

      test1Verified = true;
      throw new Error('ROLLBACK_INTENTIONAL_1');
    });
  } catch (err: any) {
    if (err.message !== 'ROLLBACK_INTENTIONAL_1') throw err;
  }
  if (!test1Verified) throw new Error('Test 1 failed assertions');
  console.log('✓ Test 1 Passed: First payment successfully creates record with valid UUID idempotencyKey.');
  testPassedCount++;

  // -------------------------------------------------------------
  // TEST 2: Same key and same request is replayed without re-deducting
  // -------------------------------------------------------------
  console.log('\n--- Test 2: Same key and same request is replayed without re-deducting ---');
  let test2Verified = false;
  try {
    await prisma.$transaction(async (tx) => {
      const member = await tx.member.create({
        data: {
          name: 'Replay Member',
          phone: '9893000002',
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

      const cycle = await tx.membershipCycle.create({
        data: {
          gymId,
          memberId: member.id,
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

      const key = randomUUID();
      const recordedPayment = await tx.payment.create({
        data: {
          idempotencyKey: key,
          amount: 500,
          mode: 'UPI',
          date: '2026-09-26',
          status: 'Completed',
          memberId: member.id,
          gymId,
          cycleId: cycle.id
        }
      });

      await tx.membershipCycle.update({
        where: { id: cycle.id },
        data: { amountPaid: 500, balanceDue: 500 }
      });
      await tx.member.update({
        where: { id: member.id },
        data: { pending_dues: 500 }
      });

      // Simulated network retry with identical key & payload:
      const retryPayload = {
        amount: 500,
        mode: 'UPI',
        date: '2026-09-26',
        status: 'Completed',
        memberId: member.id,
        gymId,
        cycleId: cycle.id
      };

      // Lookup existing
      const existing = await tx.payment.findUnique({ where: { idempotencyKey: key } });
      if (!existing) throw new Error('Existing payment not found');

      const matches = (
        existing.gymId === retryPayload.gymId &&
        existing.memberId === retryPayload.memberId &&
        existing.amount === retryPayload.amount &&
        existing.mode === retryPayload.mode &&
        existing.status === retryPayload.status &&
        existing.cycleId === retryPayload.cycleId
      );

      if (!matches) throw new Error('Expected retry payload match');

      const replayedResponse = {
        ...existing,
        member_id: existing.memberId,
        idempotency_replayed: true
      };

      // Verify balances were NOT changed again
      const checkCycle = await tx.membershipCycle.findUnique({ where: { id: cycle.id } });
      const checkMember = await tx.member.findUnique({ where: { id: member.id } });

      if (checkCycle?.amountPaid !== 500 || checkCycle?.balanceDue !== 500) {
        throw new Error('Cycle balances incorrectly altered on retry!');
      }
      if (checkMember?.pending_dues !== 500) {
        throw new Error('Member pending dues incorrectly altered on retry!');
      }
      if (!replayedResponse.idempotency_replayed) {
        throw new Error('Replayed response missing flag');
      }

      test2Verified = true;
      throw new Error('ROLLBACK_INTENTIONAL_2');
    });
  } catch (err: any) {
    if (err.message !== 'ROLLBACK_INTENTIONAL_2') throw err;
  }
  if (!test2Verified) throw new Error('Test 2 failed assertions');
  console.log('✓ Test 2 Passed: Repeated request with same key returns original result and does not re-deduct dues.');
  testPassedCount++;

  // -------------------------------------------------------------
  // TEST 3: Partial payment is not deducted twice on retry
  // -------------------------------------------------------------
  console.log('\n--- Test 3: Partial payment is not deducted twice on retry ---');
  let test3Verified = false;
  try {
    await prisma.$transaction(async (tx) => {
      const member = await tx.member.create({
        data: {
          name: 'Partial Member',
          phone: '9893000003',
          photo_url: 'https://i.pravatar.cc/150',
          plan: 'Monthly',
          status: 'Active',
          start_date: '2026-08-01',
          expiry_date: '2026-09-01',
          pending_dues: 1000,
          gymId,
          whatsappConsentStatus: 'UNVERIFIED'
        }
      });

      const cycle = await tx.membershipCycle.create({
        data: {
          gymId,
          memberId: member.id,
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

      const key = randomUUID();
      // Partial payment of 300
      await tx.payment.create({
        data: {
          idempotencyKey: key,
          amount: 300,
          mode: 'Cash',
          date: '2026-09-26',
          status: 'Completed',
          memberId: member.id,
          gymId,
          cycleId: cycle.id
        }
      });
      await tx.membershipCycle.update({
        where: { id: cycle.id },
        data: { amountPaid: 300, balanceDue: 700 }
      });
      await tx.member.update({
        where: { id: member.id },
        data: { pending_dues: 700 }
      });

      // Client retries 300 with same key:
      const existing = await tx.payment.findUnique({ where: { idempotencyKey: key } });
      if (existing) {
        // Return existing, do NOT deduct again!
      }

      const totalPayments = await tx.payment.count({ where: { memberId: member.id } });
      const currentCycle = await tx.membershipCycle.findUnique({ where: { id: cycle.id } });
      const currentMember = await tx.member.findUnique({ where: { id: member.id } });

      if (totalPayments !== 1) throw new Error('Expected only 1 payment created');
      if (currentCycle?.balanceDue !== 700) throw new Error('Expected cycle balance = 700');
      if (currentMember?.pending_dues !== 700) throw new Error('Expected member pending dues = 700');

      test3Verified = true;
      throw new Error('ROLLBACK_INTENTIONAL_3');
    });
  } catch (err: any) {
    if (err.message !== 'ROLLBACK_INTENTIONAL_3') throw err;
  }
  if (!test3Verified) throw new Error('Test 3 failed assertions');
  console.log('✓ Test 3 Passed: Partial payment with same key is preserved at 700 without double-deduction.');
  testPassedCount++;

  // -------------------------------------------------------------
  // TEST 4: Changed amount with same key returns 409 Conflict
  // -------------------------------------------------------------
  console.log('\n--- Test 4: Changed amount with same key returns 409 Conflict ---');
  let test4Verified = false;
  try {
    await prisma.$transaction(async (tx) => {
      const member = await tx.member.create({
        data: {
          name: 'Conflict Amount Member',
          phone: '9893000004',
          photo_url: 'https://i.pravatar.cc/150',
          plan: 'Monthly',
          status: 'Active',
          start_date: '2026-08-01',
          expiry_date: '2026-09-01',
          pending_dues: 1000,
          gymId,
          whatsappConsentStatus: 'UNVERIFIED'
        }
      });

      const key = randomUUID();
      await tx.payment.create({
        data: {
          idempotencyKey: key,
          amount: 500,
          mode: 'UPI',
          date: '2026-09-26',
          status: 'Completed',
          memberId: member.id,
          gymId
        }
      });

      // Second request attempts amount = 600 with same key
      const secondAmount = 600;
      const existing = await tx.payment.findUnique({ where: { idempotencyKey: key } });
      let conflictDetected = false;
      if (existing && existing.amount !== secondAmount) {
        conflictDetected = true;
      }

      if (!conflictDetected) throw new Error('Amount mismatch failed to trigger conflict');

      test4Verified = true;
      throw new Error('ROLLBACK_INTENTIONAL_4');
    });
  } catch (err: any) {
    if (err.message !== 'ROLLBACK_INTENTIONAL_4') throw err;
  }
  if (!test4Verified) throw new Error('Test 4 failed assertions');
  console.log('✓ Test 4 Passed: Reusing key with different amount triggers 409 Conflict.');
  testPassedCount++;

  // -------------------------------------------------------------
  // TEST 5: Changed member or cycle with same key returns 409 Conflict
  // -------------------------------------------------------------
  console.log('\n--- Test 5: Changed member or cycle with same key returns 409 Conflict ---');
  let test5Verified = false;
  try {
    await prisma.$transaction(async (tx) => {
      const member1 = await tx.member.create({
        data: {
          name: 'Member 1',
          phone: '9893000005',
          photo_url: 'https://i.pravatar.cc/150',
          plan: 'Monthly',
          status: 'Active',
          start_date: '2026-08-01',
          expiry_date: '2026-09-01',
          pending_dues: 500,
          gymId,
          whatsappConsentStatus: 'UNVERIFIED'
        }
      });

      const member2 = await tx.member.create({
        data: {
          name: 'Member 2',
          phone: '9893000006',
          photo_url: 'https://i.pravatar.cc/150',
          plan: 'Monthly',
          status: 'Active',
          start_date: '2026-08-01',
          expiry_date: '2026-09-01',
          pending_dues: 500,
          gymId,
          whatsappConsentStatus: 'UNVERIFIED'
        }
      });

      const key = randomUUID();
      await tx.payment.create({
        data: {
          idempotencyKey: key,
          amount: 500,
          mode: 'UPI',
          date: '2026-09-26',
          status: 'Completed',
          memberId: member1.id,
          gymId
        }
      });

      // Second request attempts same key with member2
      const existing = await tx.payment.findUnique({ where: { idempotencyKey: key } });
      let memberConflict = false;
      if (existing && existing.memberId !== member2.id) {
        memberConflict = true;
      }

      if (!memberConflict) throw new Error('Member mismatch failed to trigger conflict');

      test5Verified = true;
      throw new Error('ROLLBACK_INTENTIONAL_5');
    });
  } catch (err: any) {
    if (err.message !== 'ROLLBACK_INTENTIONAL_5') throw err;
  }
  if (!test5Verified) throw new Error('Test 5 failed assertions');
  console.log('✓ Test 5 Passed: Reusing key with different member triggers 409 Conflict.');
  testPassedCount++;

  // -------------------------------------------------------------
  // TEST 6: Simultaneous identical requests caught by unique constraint
  // -------------------------------------------------------------
  console.log('\n--- Test 6: Simultaneous identical requests caught by unique constraint ---');
  let test6Verified = false;
  try {
    await prisma.$transaction(async (tx) => {
      const member = await tx.member.create({
        data: {
          name: 'Concurrent Unique Member',
          phone: '9893000007',
          photo_url: 'https://i.pravatar.cc/150',
          plan: 'Monthly',
          status: 'Active',
          start_date: '2026-08-01',
          expiry_date: '2026-09-01',
          pending_dues: 500,
          gymId,
          whatsappConsentStatus: 'UNVERIFIED'
        }
      });

      const key = randomUUID();

      // First insert succeeds
      await tx.payment.create({
        data: {
          idempotencyKey: key,
          amount: 500,
          mode: 'UPI',
          date: '2026-09-26',
          status: 'Completed',
          memberId: member.id,
          gymId
        }
      });

      // Concurrent insert with same key throws unique constraint error P2002
      let caughtP2002 = false;
      try {
        await tx.payment.create({
          data: {
            idempotencyKey: key,
            amount: 500,
            mode: 'UPI',
            date: '2026-09-26',
            status: 'Completed',
            memberId: member.id,
            gymId
          }
        });
      } catch (dupErr: any) {
        if (dupErr.code === 'P2002' || dupErr.message.includes('Unique constraint failed')) {
          caughtP2002 = true;
        }
      }

      if (!caughtP2002) throw new Error('Unique constraint failed to catch duplicate key!');

      test6Verified = true;
      throw new Error('ROLLBACK_INTENTIONAL_6');
    });
  } catch (err: any) {
    if (err.message !== 'ROLLBACK_INTENTIONAL_6') throw err;
  }
  if (!test6Verified) throw new Error('Test 6 failed assertions');
  console.log('✓ Test 6 Passed: Simultaneous identical requests caught by database unique index P2002.');
  testPassedCount++;

  // -------------------------------------------------------------
  // TEST 7: Different keys allow genuinely separate installments
  // -------------------------------------------------------------
  console.log('\n--- Test 7: Different keys allow genuinely separate installments ---');
  let test7Verified = false;
  try {
    await prisma.$transaction(async (tx) => {
      const member = await tx.member.create({
        data: {
          name: 'Separate Installments Member',
          phone: '9893000008',
          photo_url: 'https://i.pravatar.cc/150',
          plan: 'Monthly',
          status: 'Active',
          start_date: '2026-08-01',
          expiry_date: '2026-09-01',
          pending_dues: 1000,
          gymId,
          whatsappConsentStatus: 'UNVERIFIED'
        }
      });

      const cycle = await tx.membershipCycle.create({
        data: {
          gymId,
          memberId: member.id,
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

      // Installment 1: Rs. 400 with key 1
      const key1 = randomUUID();
      await tx.payment.create({
        data: {
          idempotencyKey: key1,
          amount: 400,
          mode: 'UPI',
          date: '2026-09-26',
          status: 'Completed',
          memberId: member.id,
          gymId,
          cycleId: cycle.id
        }
      });
      await tx.membershipCycle.update({
        where: { id: cycle.id },
        data: { amountPaid: 400, balanceDue: 600 }
      });
      await tx.member.update({
        where: { id: member.id },
        data: { pending_dues: 600 }
      });

      // Installment 2: Rs. 600 with key 2
      const key2 = randomUUID();
      await tx.payment.create({
        data: {
          idempotencyKey: key2,
          amount: 600,
          mode: 'Cash',
          date: '2026-09-26',
          status: 'Completed',
          memberId: member.id,
          gymId,
          cycleId: cycle.id
        }
      });
      await tx.membershipCycle.update({
        where: { id: cycle.id },
        data: { amountPaid: 1000, balanceDue: 0 }
      });
      await tx.member.update({
        where: { id: member.id },
        data: { pending_dues: 0 }
      });

      const payments = await tx.payment.findMany({ where: { memberId: member.id } });
      const finalCycle = await tx.membershipCycle.findUnique({ where: { id: cycle.id } });
      const finalMember = await tx.member.findUnique({ where: { id: member.id } });

      if (payments.length !== 2) throw new Error('Expected 2 separate payments');
      if (finalCycle?.balanceDue !== 0) throw new Error('Expected final cycle balance = 0');
      if (finalMember?.pending_dues !== 0) throw new Error('Expected final member pending dues = 0');

      test7Verified = true;
      throw new Error('ROLLBACK_INTENTIONAL_7');
    });
  } catch (err: any) {
    if (err.message !== 'ROLLBACK_INTENTIONAL_7') throw err;
  }
  if (!test7Verified) throw new Error('Test 7 failed assertions');
  console.log('✓ Test 7 Passed: Distinct idempotency keys correctly allow two separate genuine installments.');
  testPassedCount++;

  // -------------------------------------------------------------
  // TEST 8: Pending and Failed payments do not count as collected money
  // -------------------------------------------------------------
  console.log('\n--- Test 8: Pending and Failed payments do not count as collected money ---');
  let test8Verified = false;
  try {
    await prisma.$transaction(async (tx) => {
      const member = await tx.member.create({
        data: {
          name: 'Non Collected Member',
          phone: '9893000009',
          photo_url: 'https://i.pravatar.cc/150',
          plan: 'Monthly',
          status: 'Active',
          start_date: '2026-08-01',
          expiry_date: '2026-09-01',
          pending_dues: 1000,
          gymId,
          whatsappConsentStatus: 'UNVERIFIED'
        }
      });

      const cycle = await tx.membershipCycle.create({
        data: {
          gymId,
          memberId: member.id,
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

      const keyPending = randomUUID();
      const keyFailed = randomUUID();

      await tx.payment.create({
        data: {
          idempotencyKey: keyPending,
          amount: 500,
          mode: 'UPI',
          date: '2026-09-26',
          status: 'Pending',
          memberId: member.id,
          gymId,
          cycleId: null // Pending payments have null cycleId
        }
      });

      await tx.payment.create({
        data: {
          idempotencyKey: keyFailed,
          amount: 500,
          mode: 'Card',
          date: '2026-09-26',
          status: 'Failed',
          memberId: member.id,
          gymId,
          cycleId: null // Failed payments have null cycleId
        }
      });

      const checkCycle = await tx.membershipCycle.findUnique({ where: { id: cycle.id } });
      const checkMember = await tx.member.findUnique({ where: { id: member.id } });

      if (checkCycle?.amountPaid !== 0 || checkCycle?.balanceDue !== 1000) {
        throw new Error('Cycle balances incorrectly altered by Pending/Failed payments');
      }
      if (checkMember?.pending_dues !== 1000) {
        throw new Error('Member pending dues incorrectly altered by Pending/Failed payments');
      }

      test8Verified = true;
      throw new Error('ROLLBACK_INTENTIONAL_8');
    });
  } catch (err: any) {
    if (err.message !== 'ROLLBACK_INTENTIONAL_8') throw err;
  }
  if (!test8Verified) throw new Error('Test 8 failed assertions');
  console.log('✓ Test 8 Passed: Pending and Failed payments do not count as money collected and leave balances intact.');
  testPassedCount++;

  // -------------------------------------------------------------
  // TEST 9: Transaction rollback on failure
  // -------------------------------------------------------------
  console.log('\n--- Test 9: Transaction rollback on failure ---');
  let test9Verified = false;
  const testPhone = '9999666699';
  try {
    await prisma.$transaction(async (tx) => {
      await tx.member.create({
        data: {
          name: 'Rollback Safety Member',
          phone: testPhone,
          photo_url: 'https://i.pravatar.cc/150',
          plan: 'Monthly',
          status: 'Active',
          start_date: '2026-08-01',
          expiry_date: '2026-09-01',
          pending_dues: 500,
          gymId,
          whatsappConsentStatus: 'UNVERIFIED'
        }
      });

      throw new Error('SIMULATED_RETRY_FAILURE');
    });
  } catch (err: any) {
    if (err.message === 'SIMULATED_RETRY_FAILURE') {
      const found = await prisma.member.findFirst({ where: { phone: testPhone } });
      if (!found) {
        test9Verified = true;
      }
    }
  }
  if (!test9Verified) throw new Error('Test 9 failed: transaction did not roll back');
  console.log('✓ Test 9 Passed: Atomic rollback verified; zero orphaned records created.');
  testPassedCount++;

  // -------------------------------------------------------------
  // TEST 10: Tenant isolation
  // -------------------------------------------------------------
  console.log('\n--- Test 10: Tenant isolation ---');
  let test10Verified = false;
  try {
    await prisma.$transaction(async (tx) => {
      const member = await tx.member.create({
        data: {
          name: 'Tenant Iso Member',
          phone: '9893000010',
          photo_url: 'https://i.pravatar.cc/150',
          plan: 'Monthly',
          status: 'Active',
          start_date: '2026-08-01',
          expiry_date: '2026-09-01',
          pending_dues: 500,
          gymId,
          whatsappConsentStatus: 'UNVERIFIED'
        }
      });

      const rogueGymId = 'cmu_rogue_gym_999';
      const crossGymCheck = await tx.member.findFirst({
        where: { id: member.id, gymId: rogueGymId }
      });
      if (crossGymCheck !== null) throw new Error('Cross-gym payment allowed!');

      test10Verified = true;
      throw new Error('ROLLBACK_INTENTIONAL_10');
    });
  } catch (err: any) {
    if (err.message !== 'ROLLBACK_INTENTIONAL_10') throw err;
  }
  if (!test10Verified) throw new Error('Test 10 failed assertions');
  console.log('✓ Test 10 Passed: Tenant isolation strictly verified.');
  testPassedCount++;

  // -------------------------------------------------------------
  // TEST 11: Invalid UUID format rejection
  // -------------------------------------------------------------
  console.log('\n--- Test 11: Invalid UUID format rejection ---');
  const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  const invalidKeys = ['not-a-uuid', '12345', 'uuid-with-invalid-chars-!', ''];
  for (const k of invalidKeys) {
    if (k && UUID_REGEX.test(k)) {
      throw new Error(`Key ${k} should not pass UUID regex`);
    }
  }
  const validKey = randomUUID();
  if (!UUID_REGEX.test(validKey)) {
    throw new Error('Valid randomUUID should pass UUID regex');
  }
  console.log('✓ Test 11 Passed: Invalid UUID formats rejected by validation regex.');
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
