import { PrismaClient } from '@prisma/client';
import dotenv from 'dotenv';
import jwt from 'jsonwebtoken';
import { assertSafeForTestMutations } from './test-safety-guard';

dotenv.config({ override: true });

const prisma = new PrismaClient();

async function runAudit() {
  assertSafeForTestMutations('Phase A4.6C-3B tests');
  console.log('=== STARTING PHASE A4.6C-3B RENEWAL RETRY SAFETY AUDIT ===');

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
    ReminderDispatch: await prisma.reminderDispatch.count()
  };
  console.log('Baseline Database Counts before audit:', baselineCounts);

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
    Cookie: `auth_token=${authToken}`
  };

  const syntheticMemberIds: string[] = [];

  try {
    // -------------------------------------------------------------
    // SCENARIO 1 & 2: Successful renewal, followed by IDENTICAL repeat request
    // Test 2A: With original_expiry_date
    // Test 2B: Without original_expiry_date (raw API call / network replay)
    // -------------------------------------------------------------
    console.log('\n--- Scenario 1 & 2A: Submit renewal, then repeat IDENTICAL request WITH original_expiry_date ---');
    const memberA = await prisma.member.create({
      data: {
        gymId,
        name: 'Synthetic Retry Audit A',
        phone: '9895000111',
        photo_url: 'https://i.pravatar.cc/150',
        plan: 'Monthly',
        status: 'Active',
        start_date: '2026-08-01',
        expiry_date: '2026-09-01',
        pending_dues: 0,
        due_date: null
      }
    });
    syntheticMemberIds.push(memberA.id);

    const payloadA = {
      plan: 'Monthly',
      membership_fee: 1000,
      dues_enabled: false,
      renewal_date: '2026-09-27',
      payment_mode: 'UPI',
      original_expiry_date: '2026-09-01',
      original_pending_dues: 0
    };

    // First request
    const resA1 = await fetch(`${baseUrl}/api/members/${memberA.id}/renew`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify(payloadA)
    });
    const bodyA1 = await resA1.json();
    console.log(`Request 1 (A): Status ${resA1.status}, Cycle #${bodyA1.renewal?.cycleNumber}, Expiry: ${bodyA1.renewal?.newExpiryDate}`);

    // Identical second request (after first completed)
    const resA2 = await fetch(`${baseUrl}/api/members/${memberA.id}/renew`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify(payloadA)
    });
    const bodyA2 = await resA2.json();
    console.log(`Request 2 (A - Identical Repeat): Status ${resA2.status}, Body:`, bodyA2);

    const cyclesA = await prisma.membershipCycle.findMany({ where: { memberId: memberA.id } });
    const paymentsA = await prisma.payment.findMany({ where: { memberId: memberA.id } });
    console.log(`Cycles in DB for Member A: ${cyclesA.length}, Payments in DB: ${paymentsA.length}`);

    // -------------------------------------------------------------
    // Scenario 2B: Repeat request WITHOUT original_expiry_date
    // -------------------------------------------------------------
    console.log('\n--- Scenario 2B: Repeat request WITHOUT original_expiry_date (API caller / script replay) ---');
    const memberB = await prisma.member.create({
      data: {
        gymId,
        name: 'Synthetic Retry Audit B',
        phone: '9895000222',
        photo_url: 'https://i.pravatar.cc/150',
        plan: 'Monthly',
        status: 'Active',
        start_date: '2026-08-01',
        expiry_date: '2026-09-01',
        pending_dues: 0,
        due_date: null
      }
    });
    syntheticMemberIds.push(memberB.id);

    const payloadB = {
      plan: 'Monthly',
      membership_fee: 1000,
      dues_enabled: false,
      renewal_date: '2026-09-27',
      payment_mode: 'UPI'
      // Notice: NO original_expiry_date supplied!
    };

    const resB1 = await fetch(`${baseUrl}/api/members/${memberB.id}/renew`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify(payloadB)
    });
    const bodyB1 = await resB1.json();
    console.log(`Request 1 (B): Status ${resB1.status}, Cycle #${bodyB1.renewal?.cycleNumber}, Expiry: ${bodyB1.renewal?.newExpiryDate}`);

    // Replay identical request without original_expiry_date
    const resB2 = await fetch(`${baseUrl}/api/members/${memberB.id}/renew`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify(payloadB)
    });
    const bodyB2 = await resB2.json();
    console.log(`Request 2 (B - Replay without original_expiry_date): Status ${resB2.status}, Cycle #${bodyB2.renewal?.cycleNumber}, Expiry: ${bodyB2.renewal?.newExpiryDate}`);

    const cyclesB = await prisma.membershipCycle.findMany({ where: { memberId: memberB.id } });
    const paymentsB = await prisma.payment.findMany({ where: { memberId: memberB.id } });
    console.log(`Cycles in DB for Member B: ${cyclesB.length}, Payments in DB: ${paymentsB.length}`);

    // -------------------------------------------------------------
    // Scenario 3: Repeat a full-payment renewal
    // -------------------------------------------------------------
    console.log('\n--- Scenario 3: Repeat a full-payment renewal ---');
    const memberC = await prisma.member.create({
      data: {
        gymId,
        name: 'Synthetic Retry Audit C Full Pay',
        phone: '9895000333',
        photo_url: 'https://i.pravatar.cc/150',
        plan: 'Quarterly',
        status: 'Active',
        start_date: '2026-06-01',
        expiry_date: '2026-09-01',
        pending_dues: 0,
        due_date: null
      }
    });
    syntheticMemberIds.push(memberC.id);

    const payloadC = {
      plan: 'Quarterly',
      membership_fee: 2500,
      dues_enabled: false,
      renewal_date: '2026-09-27',
      payment_mode: 'UPI',
      original_expiry_date: '2026-09-01',
      original_pending_dues: 0
    };

    const resC1 = await fetch(`${baseUrl}/api/members/${memberC.id}/renew`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify(payloadC)
    });
    const bodyC1 = await resC1.json();
    console.log(`Request 1 (C): Status ${resC1.status}, Cycle #${bodyC1.renewal?.cycleNumber}, Paid: ₹${bodyC1.renewal?.amountPaid}`);

    const resC2 = await fetch(`${baseUrl}/api/members/${memberC.id}/renew`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify(payloadC)
    });
    const bodyC2 = await resC2.json();
    console.log(`Request 2 (C): Status ${resC2.status}, Body:`, bodyC2);

    const cyclesC = await prisma.membershipCycle.findMany({ where: { memberId: memberC.id } });
    const paymentsC = await prisma.payment.findMany({ where: { memberId: memberC.id } });
    console.log(`Cycles in DB for Member C: ${cyclesC.length}, Payments in DB: ${paymentsC.length}`);

    // -------------------------------------------------------------
    // Scenario 4: Repeat a zero-payment renewal
    // -------------------------------------------------------------
    console.log('\n--- Scenario 4: Repeat a zero-payment renewal (dues deferred) ---');
    const memberD = await prisma.member.create({
      data: {
        gymId,
        name: 'Synthetic Retry Audit D Zero Pay',
        phone: '9895000444',
        photo_url: 'https://i.pravatar.cc/150',
        plan: 'Monthly',
        status: 'Active',
        start_date: '2026-08-01',
        expiry_date: '2026-09-01',
        pending_dues: 0,
        due_date: null
      }
    });
    syntheticMemberIds.push(memberD.id);

    const payloadD = {
      plan: 'Monthly',
      membership_fee: 1000,
      dues_enabled: true,
      amount_paid: 0, // ZERO PAYMENT
      due_date: '2026-10-15',
      renewal_date: '2026-09-27',
      payment_mode: 'Cash',
      original_expiry_date: '2026-09-01',
      original_pending_dues: 0
    };

    const resD1 = await fetch(`${baseUrl}/api/members/${memberD.id}/renew`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify(payloadD)
    });
    const bodyD1 = await resD1.json();
    console.log(`Request 1 (D): Status ${resD1.status}, Cycle #${bodyD1.renewal?.cycleNumber}, Paid: ₹${bodyD1.renewal?.amountPaid}, Dues: ₹${bodyD1.renewal?.pendingDues}`);

    const resD2 = await fetch(`${baseUrl}/api/members/${memberD.id}/renew`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify(payloadD)
    });
    const bodyD2 = await resD2.json();
    console.log(`Request 2 (D): Status ${resD2.status}, Body:`, bodyD2);

    const cyclesD = await prisma.membershipCycle.findMany({ where: { memberId: memberD.id } });
    const paymentsD = await prisma.payment.findMany({ where: { memberId: memberD.id } });
    console.log(`Cycles in DB for Member D: ${cyclesD.length}, Payments in DB: ${paymentsD.length}`);

    // -------------------------------------------------------------
    // Scenario 5: Repeat an early renewal
    // -------------------------------------------------------------
    console.log('\n--- Scenario 5: Repeat an early renewal ---');
    const memberE = await prisma.member.create({
      data: {
        gymId,
        name: 'Synthetic Retry Audit E Early',
        phone: '9895000555',
        photo_url: 'https://i.pravatar.cc/150',
        plan: 'Monthly',
        status: 'Active',
        start_date: '2026-09-15',
        expiry_date: '2026-10-15', // Active until Oct 15
        pending_dues: 0,
        due_date: null
      }
    });
    syntheticMemberIds.push(memberE.id);

    const payloadE = {
      plan: 'Monthly',
      membership_fee: 1000,
      dues_enabled: false,
      renewal_date: '2026-09-27',
      payment_mode: 'Cash',
      original_expiry_date: '2026-10-15',
      original_pending_dues: 0
    };

    const resE1 = await fetch(`${baseUrl}/api/members/${memberE.id}/renew`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify(payloadE)
    });
    const bodyE1 = await resE1.json();
    console.log(`Request 1 (E): Status ${resE1.status}, Cycle #${bodyE1.renewal?.cycleNumber}, Expiry: ${bodyE1.renewal?.newExpiryDate}`);

    const resE2 = await fetch(`${baseUrl}/api/members/${memberE.id}/renew`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify(payloadE)
    });
    const bodyE2 = await resE2.json();
    console.log(`Request 2 (E): Status ${resE2.status}, Body:`, bodyE2);

    const cyclesE = await prisma.membershipCycle.findMany({ where: { memberId: memberE.id } });
    const paymentsE = await prisma.payment.findMany({ where: { memberId: memberE.id } });
    console.log(`Cycles in DB for Member E: ${cyclesE.length}, Payments in DB: ${paymentsE.length}`);

    // -------------------------------------------------------------
    // Scenario 6: Concurrent renewal requests
    // -------------------------------------------------------------
    console.log('\n--- Scenario 6: Concurrent renewal requests ---');
    const memberF = await prisma.member.create({
      data: {
        gymId,
        name: 'Synthetic Retry Audit F Concurrent',
        phone: '9895000666',
        photo_url: 'https://i.pravatar.cc/150',
        plan: 'Monthly',
        status: 'Active',
        start_date: '2026-08-01',
        expiry_date: '2026-09-01',
        pending_dues: 0,
        due_date: null
      }
    });
    syntheticMemberIds.push(memberF.id);

    const payloadF = JSON.stringify({
      plan: 'Monthly',
      membership_fee: 1000,
      dues_enabled: false,
      renewal_date: '2026-09-27',
      payment_mode: 'UPI',
      original_expiry_date: '2026-09-01',
      original_pending_dues: 0
    });

    const [concA, concB] = await Promise.all([
      fetch(`${baseUrl}/api/members/${memberF.id}/renew`, {
        method: 'POST',
        headers: authHeaders,
        body: payloadF
      }),
      fetch(`${baseUrl}/api/members/${memberF.id}/renew`, {
        method: 'POST',
        headers: authHeaders,
        body: payloadF
      })
    ]);

    console.log(`Concurrent responses: Request A = ${concA.status}, Request B = ${concB.status}`);
    const cyclesF = await prisma.membershipCycle.findMany({ where: { memberId: memberF.id } });
    const paymentsF = await prisma.payment.findMany({ where: { memberId: memberF.id } });
    console.log(`Cycles in DB for Member F: ${cyclesF.length}, Payments in DB: ${paymentsF.length}`);

  } finally {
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
    console.log('✓ Cleanup complete.');
  }

  // Count check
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
  console.log('Post-audit Database Counts:', postTestCounts);

  for (const [table, count] of Object.entries(baselineCounts)) {
    if (postTestCounts[table as keyof typeof postTestCounts] !== count) {
      throw new Error(`CRITICAL INVARIANT BREACH: Table ${table} leaked synthetic rows! Expected ${count}, got ${postTestCounts[table as keyof typeof postTestCounts]}`);
    }
  }
  console.log('✓ All database counts are 100.00% identical to baseline. Zero synthetic records leaked.');
  console.log('=== AUDIT RUN COMPLETED ===');
}

runAudit()
  .catch(e => {
    console.error('Audit failed:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
