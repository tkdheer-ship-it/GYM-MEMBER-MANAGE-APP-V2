import { PrismaClient } from '@prisma/client';
import jwt from 'jsonwebtoken';
import dotenv from 'dotenv';
import http from 'http';
import { assertSafeForTestMutations } from './test-safety-guard';

dotenv.config();

const prisma = new PrismaClient();
const SESSION_SECRET = process.env.SESSION_SECRET || 'replace-with-a-long-random-secret';
const PORT = 3000;

function addCalendarDays(dateStr: string, days: number): string {
  const [year, month, day] = dateStr.split('-').map(Number);
  const d = new Date(Date.UTC(year, month - 1, day));
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function getGymTimezoneTodayString(timezone: string = 'Asia/Kolkata'): string {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  });
  return formatter.format(new Date());
}

async function apiRequest(path: string, options: { method?: string; token?: string; body?: any } = {}) {
  return new Promise<{ status: number; body: any }>((resolve, reject) => {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json'
    };
    if (options.token) {
      headers['Cookie'] = `auth_token=${options.token}`;
    }
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port: PORT,
        path,
        method: options.method || 'GET',
        headers
      },
      (res) => {
        let data = '';
        res.on('data', chunk => data += chunk);
        res.on('end', () => {
          try {
            resolve({ status: res.statusCode || 500, body: JSON.parse(data) });
          } catch (e) {
            resolve({ status: res.statusCode || 500, body: data });
          }
        });
      }
    );
    req.on('error', reject);
    if (options.body) {
      req.write(JSON.stringify(options.body));
    }
    req.end();
  });
}

async function runTests() {
  assertSafeForTestMutations('Phase A4.5A tests');
  console.log('--- STARTING PHASE A4.5A AUTOMATION DRY-RUN TESTS ---');
  let failures = 0;

  function assert(condition: boolean, msg: string) {
    if (condition) {
      console.log(`  ✓ ${msg}`);
    } else {
      console.error(`  ✗ FAIL: ${msg}`);
      failures++;
    }
  }

  const today = getGymTimezoneTodayString('Asia/Kolkata');
  const target7Days = addCalendarDays(today, 7);
  const target3Days = addCalendarDays(today, 3);
  const targetExpired = addCalendarDays(today, -1);
  const runId = Date.now();

  console.log(`Today: ${today}, +7d: ${target7Days}, +3d: ${target3Days}, -1d: ${targetExpired}`);

  // 1. Initial database counts
  const initialMessageCount = await prisma.message.count();
  const initialAuditLogCount = await prisma.auditLog.count();
  console.log(`Initial Messages: ${initialMessageCount}, Initial AuditLogs: ${initialAuditLogCount}`);

  // 2. Setup isolated test gyms
  const gymA = await prisma.gym.create({
    data: {
      name: `DryRun Gym A ${runId}`,
      slug: `dryrun-gym-a-${runId}`,
      phone: '9876543201',
      status: 'active'
    }
  });

  const gymB = await prisma.gym.create({
    data: {
      name: `DryRun Gym B ${runId}`,
      slug: `dryrun-gym-b-${runId}`,
      phone: '9876543202',
      status: 'active'
    }
  });

  // Setup Membership Plans for Gym A
  await prisma.membershipPlan.create({
    data: {
      gymId: gymA.id,
      name: 'Gold',
      durationMonths: 1,
      price: 2000,
      isActive: true
    }
  });

  await prisma.membershipPlan.create({
    data: {
      gymId: gymA.id,
      name: 'Unpriced',
      durationMonths: 1,
      price: 0,
      isActive: true
    }
  });

  // Setup Users
  const adminA = await prisma.user.create({
    data: {
      name: 'Admin Gym A',
      email: `adminA_${runId}@example.com`,
      passwordHash: 'dummy',
      role: 'admin',
      gymId: gymA.id,
      status: 'active'
    }
  });

  const staffA = await prisma.user.create({
    data: {
      name: 'Staff Gym A',
      email: `staffA_${runId}@example.com`,
      passwordHash: 'dummy',
      role: 'staff',
      gymId: gymA.id,
      status: 'active'
    }
  });

  const adminB = await prisma.user.create({
    data: {
      name: 'Admin Gym B',
      email: `adminB_${runId}@example.com`,
      passwordHash: 'dummy',
      role: 'admin',
      gymId: gymB.id,
      status: 'active'
    }
  });

  const tokenAdminA = jwt.sign({ id: adminA.id, role: adminA.role, email: adminA.email }, SESSION_SECRET, { expiresIn: '1h' });
  const tokenStaffA = jwt.sign({ id: staffA.id, role: staffA.role, email: staffA.email }, SESSION_SECRET, { expiresIn: '1h' });
  const tokenAdminB = jwt.sign({ id: adminB.id, role: adminB.role, email: adminB.email }, SESSION_SECRET, { expiresIn: '1h' });

  // Initialize reminder configs for Gym A:
  // 7-day: enabled, 3-day: enabled, expired: enabled, pending-dues: enabled
  await prisma.reminderConfig.createMany({
    data: [
      { gymId: gymA.id, type: '7-day', is_active: true, template_text: '7-day text' },
      { gymId: gymA.id, type: '3-day', is_active: true, template_text: '3-day text' },
      { gymId: gymA.id, type: 'expired', is_active: true, template_text: 'expired text' },
      { gymId: gymA.id, type: 'pending-dues', is_active: true, template_text: 'dues text' },
    ]
  });

  // Setup Fixture Members in Gym A
  // M1: 7-day Eligible (Consented, valid plan)
  const m1 = await prisma.member.create({
    data: {
      gymId: gymA.id,
      name: 'Rohan Sharma',
      phone: '9876500001',
      photo_url: '',
      plan: 'Gold',
      status: 'Active',
      start_date: addCalendarDays(today, -23),
      expiry_date: target7Days,
      pending_dues: 0,
      whatsappConsentStatus: 'CONSENTED',
      whatsappConsentPhone: '+919876500001',
      whatsappConsentSource: 'WALK_IN',
      whatsappConsentAt: new Date()
    }
  });

  // M2: 7-day Unverified consent
  const m2 = await prisma.member.create({
    data: {
      gymId: gymA.id,
      name: 'Aarav Patel',
      phone: '9876500002',
      photo_url: '',
      plan: 'Gold',
      status: 'Active',
      start_date: addCalendarDays(today, -23),
      expiry_date: target7Days,
      pending_dues: 0,
      whatsappConsentStatus: 'UNVERIFIED'
    }
  });

  // M3: 3-day Opted Out
  const m3 = await prisma.member.create({
    data: {
      gymId: gymA.id,
      name: 'Priya Singh',
      phone: '9876500003',
      photo_url: '',
      plan: 'Gold',
      status: 'Active',
      start_date: addCalendarDays(today, -27),
      expiry_date: target3Days,
      pending_dues: 0,
      whatsappConsentStatus: 'OPTED_OUT',
      whatsappConsentWithdrawnAt: new Date()
    }
  });

  // M4: 3-day Phone Mismatch (Consent phone does not match member phone)
  const m4 = await prisma.member.create({
    data: {
      gymId: gymA.id,
      name: 'Sunil Kumar',
      phone: '9876500004',
      photo_url: '',
      plan: 'Gold',
      status: 'Active',
      start_date: addCalendarDays(today, -27),
      expiry_date: target3Days,
      pending_dues: 0,
      whatsappConsentStatus: 'CONSENTED',
      whatsappConsentPhone: '+919876599999', // Mismatched!
      whatsappConsentSource: 'WALK_IN',
      whatsappConsentAt: new Date()
    }
  });

  // M5: 3-day Missing Plan Pricing
  const m5 = await prisma.member.create({
    data: {
      gymId: gymA.id,
      name: 'Deepak Verma',
      phone: '9876500005',
      photo_url: '',
      plan: 'Unpriced', // price 0
      status: 'Active',
      start_date: addCalendarDays(today, -27),
      expiry_date: target3Days,
      pending_dues: 0,
      whatsappConsentStatus: 'CONSENTED',
      whatsappConsentPhone: '+919876500005',
      whatsappConsentSource: 'DIGITAL_FORM',
      whatsappConsentAt: new Date()
    }
  });

  // M6: Expired Yesterday Eligible
  const m6 = await prisma.member.create({
    data: {
      gymId: gymA.id,
      name: 'Neha Gupta',
      phone: '9876500006',
      photo_url: '',
      plan: 'Gold',
      status: 'Active',
      start_date: addCalendarDays(today, -31),
      expiry_date: targetExpired,
      pending_dues: 0,
      whatsappConsentStatus: 'CONSENTED',
      whatsappConsentPhone: '+919876500006',
      whatsappConsentSource: 'PAPER_FORM',
      whatsappConsentAt: new Date()
    }
  });

  // M7: Renewed Member (expired previously, but renewed into next cycle +25 days)
  const m7 = await prisma.member.create({
    data: {
      gymId: gymA.id,
      name: 'Ananya Roy',
      phone: '9876500007',
      photo_url: '',
      plan: 'Gold',
      status: 'Active',
      start_date: addCalendarDays(today, -5),
      expiry_date: addCalendarDays(today, 25),
      pending_dues: 0,
      whatsappConsentStatus: 'CONSENTED',
      whatsappConsentPhone: '+919876500007',
      whatsappConsentSource: 'WALK_IN'
    }
  });

  // M8: Pending Dues Eligible (Reconciled)
  const m8 = await prisma.member.create({
    data: {
      gymId: gymA.id,
      name: 'Karan Mehra',
      phone: '9876500008',
      photo_url: '',
      plan: 'Gold',
      status: 'Active',
      start_date: addCalendarDays(today, -15),
      expiry_date: addCalendarDays(today, 15),
      pending_dues: 1000,
      due_date: addCalendarDays(today, -2), // Overdue
      whatsappConsentStatus: 'CONSENTED',
      whatsappConsentPhone: '+919876500008',
      whatsappConsentSource: 'WALK_IN'
    }
  });

  // Create payment for M8: Paid 1000 of 2000 total fee
  await prisma.payment.create({
    data: {
      gymId: gymA.id,
      memberId: m8.id,
      amount: 1000,
      mode: 'UPI',
      date: addCalendarDays(today, -15),
      status: 'Completed'
    }
  });

  // M9: Fully Paid Member (pending dues 0)
  const m9 = await prisma.member.create({
    data: {
      gymId: gymA.id,
      name: 'Sameer Joshi',
      phone: '9876500009',
      photo_url: '',
      plan: 'Gold',
      status: 'Active',
      start_date: addCalendarDays(today, -15),
      expiry_date: addCalendarDays(today, 15),
      pending_dues: 0,
      whatsappConsentStatus: 'CONSENTED',
      whatsappConsentPhone: '+919876500009',
      whatsappConsentSource: 'WALK_IN'
    }
  });

  // Member in Gym B for tenant isolation testing
  const mGymB = await prisma.member.create({
    data: {
      gymId: gymB.id,
      name: 'Gym B Member',
      phone: '9876500099',
      photo_url: '',
      plan: 'Gold',
      status: 'Active',
      start_date: addCalendarDays(today, -23),
      expiry_date: target7Days,
      pending_dues: 0,
      whatsappConsentStatus: 'CONSENTED',
      whatsappConsentPhone: '+919876500099',
      whatsappConsentSource: 'WALK_IN'
    }
  });

  // Test 1: Role authorization - staff user rejected with 403
  console.log('\nTest 1: Role Authorization Check');
  const resStaff = await apiRequest('/api/automation/dry-run', { method: 'POST', token: tokenStaffA });
  assert(resStaff.status === 403, 'Staff user returns 403 Forbidden');

  // Test 2: Admin user executes dry-run successfully
  console.log('\nTest 2: Admin Dry Run Execution');
  const resAdmin = await apiRequest('/api/automation/dry-run', { method: 'POST', token: tokenAdminA });
  assert(resAdmin.status === 200, 'Admin returns 200 OK');
  assert(resAdmin.body.dryRun === true, 'Response marks dryRun === true');
  assert(resAdmin.body.productionDispatchBlocked === true, 'productionDispatchBlocked is true');
  assert(Array.isArray(resAdmin.body.productionBlockers) && resAdmin.body.productionBlockers.length > 0, 'Production blockers enumerated');

  const reminders = resAdmin.body.reminders;
  assert(!!reminders.sevenDay, 'sevenDay reminder evaluated');
  assert(!!reminders.threeDay, 'threeDay reminder evaluated');
  assert(!!reminders.expired, 'expired reminder evaluated');
  assert(!!reminders.pendingDues, 'pendingDues reminder evaluated');

  // Test 3: 7-Day Reminder Candidates
  console.log('\nTest 3: 7-Day Candidates & Consent Evaluation');
  const cand7 = reminders.sevenDay.candidates;
  const evalM1 = cand7.find((c: any) => c.memberId === m1.id);
  const evalM2 = cand7.find((c: any) => c.memberId === m2.id);

  assert(evalM1 && evalM1.eligibilityStatus === 'ELIGIBLE', 'M1 (Consented, valid data) is ELIGIBLE');
  assert(evalM1?.maskedPhone.includes('****'), 'M1 phone is properly masked');
  assert(evalM2 && evalM2.eligibilityStatus === 'BLOCKED', 'M2 (Unverified consent) is BLOCKED');
  assert(evalM2?.blockReasons.some((r: string) => r.includes('UNVERIFIED')), 'M2 block reason mentions UNVERIFIED');

  // Test 4: 3-Day Candidates (Opted Out, Phone Mismatch, Unpriced plan)
  console.log('\nTest 4: 3-Day Candidates & Blocker Rules');
  const cand3 = reminders.threeDay.candidates;
  const evalM3 = cand3.find((c: any) => c.memberId === m3.id);
  const evalM4 = cand3.find((c: any) => c.memberId === m4.id);
  const evalM5 = cand3.find((c: any) => c.memberId === m5.id);

  assert(evalM3 && evalM3.eligibilityStatus === 'BLOCKED', 'M3 (Opted out) is BLOCKED');
  assert(evalM3?.blockReasons.some((r: string) => r.includes('opted out')), 'M3 block reason mentions opted out');

  assert(evalM4 && evalM4.eligibilityStatus === 'BLOCKED', 'M4 (Phone mismatch) is BLOCKED');
  assert(evalM4?.blockReasons.some((r: string) => r.includes('Primary phone changed')), 'M4 block reason mentions phone changed');

  assert(evalM5 && evalM5.eligibilityStatus === 'BLOCKED', 'M5 (Missing renewal fee) is BLOCKED');
  assert(evalM5?.blockReasons.some((r: string) => r.includes('Missing renewal fee')), 'M5 block reason mentions renewal fee');

  // Test 5: Expired Yesterday vs Renewed Member
  console.log('\nTest 5: Expired Yesterday Window vs Renewed Members');
  const candExp = reminders.expired.candidates;
  const evalM6 = candExp.find((c: any) => c.memberId === m6.id);
  const evalM7 = candExp.find((c: any) => c.memberId === m7.id);

  assert(evalM6 && evalM6.eligibilityStatus === 'ELIGIBLE', 'M6 (Expired yesterday) is ELIGIBLE');
  assert(!evalM7, 'M7 (Renewed member) is not in expired yesterday qualifying list');

  // Test 6: Pending Dues & Reconciliation
  console.log('\nTest 6: Pending Dues & Reconciled Balances');
  const candDues = reminders.pendingDues.candidates;
  const evalM8 = candDues.find((c: any) => c.memberId === m8.id);
  const evalM9 = candDues.find((c: any) => c.memberId === m9.id);

  assert(evalM8 && evalM8.eligibilityStatus === 'ELIGIBLE', 'M8 (Reconciled balance) is ELIGIBLE');
  assert(evalM8?.details.isReconciled === true, 'M8 financial data is reconciled');
  assert(evalM8?.details.dueCategory === 'OVERDUE', 'M8 correctly categorized as OVERDUE');
  assert(!evalM9, 'M9 (Fully paid member) is not in pending dues candidates');

  // Test 7: Duplicate Prevention Audit
  console.log('\nTest 7: Duplicate Prevention Audit');
  // Insert a prior message for M1 to simulate a previous send
  await prisma.message.create({
    data: {
      gymId: gymA.id,
      memberId: m1.id,
      type: '7-day',
      templateName: 'gym_expiry_7_day_reminder',
      status: 'DELIVERED',
      provider: 'meta',
      providerMessageId: 'wamid.testM1',
      providerStatus: 'delivered',
      deliveredAt: new Date(),
      sent_at: addCalendarDays(today, -1)
    }
  });

  const resAdmin2 = await apiRequest('/api/automation/dry-run', { method: 'POST', token: tokenAdminA });
  const evalM1AfterPrior = resAdmin2.body.reminders.sevenDay.candidates.find((c: any) => c.memberId === m1.id);
  assert(evalM1AfterPrior.duplicateRisk.hasPriorSend === true, 'Prior send detected for M1');
  assert(evalM1AfterPrior.eligibilityStatus === 'BLOCKED', 'M1 is now BLOCKED due to duplicate risk');
  assert(resAdmin2.body.reminders.sevenDay.possibleDuplicateWarnings.length > 0, 'Possible duplicate warning listed');

  // Test 8: Preference Disabled check
  console.log('\nTest 8: Disabled Reminder Preference Blocker');
  await prisma.reminderConfig.update({
    where: { gymId_type: { gymId: gymA.id, type: 'expired' } },
    data: { is_active: false }
  });

  const resAdmin3 = await apiRequest('/api/automation/dry-run', { method: 'POST', token: tokenAdminA });
  const evalM6Disabled = resAdmin3.body.reminders.expired.candidates.find((c: any) => c.memberId === m6.id);
  assert(evalM6Disabled.eligibilityStatus === 'BLOCKED', 'M6 is BLOCKED when expired preference is disabled');
  assert(evalM6Disabled.blockReasons.some((r: string) => r.includes('disabled')), 'Block reason specifies preference disabled');
  assert(resAdmin3.body.reminders.expired.preferenceState.is_active === false, 'Expired preference state marked disabled');

  // Test 9: Tenant Isolation (Gym B admin cannot see Gym A candidates)
  console.log('\nTest 9: Cross-Tenant Isolation');
  const resAdminB = await apiRequest('/api/automation/dry-run', { method: 'POST', token: tokenAdminB });
  assert(resAdminB.status === 200, 'Gym B admin returns 200');
  const candB7 = resAdminB.body.reminders.sevenDay.candidates;
  assert(candB7.some((c: any) => c.memberId === mGymB.id), 'Gym B sees its own member');
  assert(!candB7.some((c: any) => c.memberId === m1.id), 'Gym B CANNOT see Gym A member');

  // Test 10: Repeated dry runs produce ZERO database records (Read-Only Guarantee)
  console.log('\nTest 10: Read-Only Guarantee (No message or audit log insertions)');
  // Execute 3 additional dry runs
  await apiRequest('/api/automation/dry-run', { method: 'POST', token: tokenAdminA });
  await apiRequest('/api/automation/dry-run', { method: 'POST', token: tokenAdminA });
  await apiRequest('/api/automation/dry-run', { method: 'POST', token: tokenAdminB });

  const finalMessageCount = await prisma.message.count();
  const finalAuditLogCount = await prisma.auditLog.count();
  // We created exactly 1 test message in Test 7
  assert(finalMessageCount === initialMessageCount + 1, `Messages count unchanged by dry-run (${finalMessageCount} === ${initialMessageCount + 1})`);
  assert(finalAuditLogCount === initialAuditLogCount, `AuditLog count unchanged (${finalAuditLogCount} === ${initialAuditLogCount})`);

  // Clean up all test data created for this test run
  console.log('\nCleaning up test artifacts...');
  await prisma.message.deleteMany({ where: { gymId: { in: [gymA.id, gymB.id] } } });
  await prisma.payment.deleteMany({ where: { gymId: { in: [gymA.id, gymB.id] } } });
  await prisma.member.deleteMany({ where: { gymId: { in: [gymA.id, gymB.id] } } });
  await prisma.membershipPlan.deleteMany({ where: { gymId: { in: [gymA.id, gymB.id] } } });
  await prisma.reminderConfig.deleteMany({ where: { gymId: { in: [gymA.id, gymB.id] } } });
  await prisma.user.deleteMany({ where: { id: { in: [adminA.id, staffA.id, adminB.id] } } });
  await prisma.gym.deleteMany({ where: { id: { in: [gymA.id, gymB.id] } } });
  console.log('Cleaned up test run artifacts.');

  console.log(`\n--- AUTOMATION DRY-RUN TESTS COMPLETE: ${failures === 0 ? 'ALL PASSED' : failures + ' FAILED'} ---`);
  if (failures > 0) {
    process.exit(1);
  }
}

runTests()
  .catch(err => {
    console.error('Test execution error:', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
