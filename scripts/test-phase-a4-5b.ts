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
  assertSafeForTestMutations('Phase A4.5B tests');
  console.log('=== STARTING PHASE A4.5B DRY-RUN ELIGIBILITY AUDIT TESTS ===');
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

  console.log(`Reference Dates -> Today: ${today}, +7d: ${target7Days}, +3d: ${target3Days}, -1d (yesterday): ${targetExpired}`);

  // 1. Snapshot database record counts
  const initialMessageCount = await prisma.message.count();
  const initialAuditLogCount = await prisma.auditLog.count();

  // 2. Setup isolated test gyms
  const gymA = await prisma.gym.create({
    data: {
      name: `Audit Gym A ${runId}`,
      slug: `audit-gym-a-${runId}`,
      phone: '9876543211',
      status: 'active'
    }
  });

  const gymB = await prisma.gym.create({
    data: {
      name: `Audit Gym B ${runId}`,
      slug: `audit-gym-b-${runId}`,
      phone: '9876543212',
      status: 'active'
    }
  });

  let adminA: any;
  let adminB: any;

  try {
    // Membership plans for Gym A
    await prisma.membershipPlan.create({
      data: {
        gymId: gymA.id,
        name: 'Monthly Gold',
        durationMonths: 1,
        price: 1500,
        isActive: true
      }
    });

    // Users
    adminA = await prisma.user.create({
      data: {
        name: 'Audit Admin A',
        email: `audit_adminA_${runId}@example.com`,
        passwordHash: 'dummy',
        role: 'admin',
        gymId: gymA.id,
        status: 'active'
      }
    });

    adminB = await prisma.user.create({
      data: {
        name: 'Audit Admin B',
        email: `audit_adminB_${runId}@example.com`,
        passwordHash: 'dummy',
        role: 'admin',
        gymId: gymB.id,
        status: 'active'
      }
    });

    const tokenAdminA = jwt.sign({ id: adminA.id, role: adminA.role, email: adminA.email }, SESSION_SECRET, { expiresIn: '1h' });
    const tokenAdminB = jwt.sign({ id: adminB.id, role: adminB.role, email: adminB.email }, SESSION_SECRET, { expiresIn: '1h' });

    // Reminder configs for Gym A (all 4 active)
    await prisma.reminderConfig.createMany({
      data: [
        { gymId: gymA.id, type: '7-day', is_active: true, template_text: '7-day text' },
        { gymId: gymA.id, type: '3-day', is_active: true, template_text: '3-day text' },
        { gymId: gymA.id, type: 'expired', is_active: true, template_text: 'expired text' },
        { gymId: gymA.id, type: 'pending-dues', is_active: true, template_text: 'dues text' },
      ]
    });

    // 3. Create isolated member fixtures according to Phase A4.5B requirements
    // Fixture 1: Active member expiring in 7 days
    const mActive7d = await prisma.member.create({
      data: {
        gymId: gymA.id,
        name: 'Active Member 7D',
        phone: '9876510001',
        photo_url: '',
        plan: 'Monthly Gold',
        status: 'Active',
        start_date: addCalendarDays(today, -23),
        expiry_date: target7Days,
        pending_dues: 0,
        whatsappConsentStatus: 'CONSENTED',
        whatsappConsentPhone: '+919876510001',
        whatsappConsentSource: 'WALK_IN',
        whatsappConsentAt: new Date()
      }
    });

    // Fixture 2: Expiring Soon member expiring in 3 days (Check 1 test)
    const mExpiringSoon3d = await prisma.member.create({
      data: {
        gymId: gymA.id,
        name: 'Expiring Soon Member 3D',
        phone: '9876510002',
        photo_url: '',
        plan: 'Monthly Gold',
        status: 'Expiring Soon',
        start_date: addCalendarDays(today, -27),
        expiry_date: target3Days,
        pending_dues: 0,
        whatsappConsentStatus: 'CONSENTED',
        whatsappConsentPhone: '+919876510002',
        whatsappConsentSource: 'WALK_IN',
        whatsappConsentAt: new Date()
      }
    });

    // Fixture 3: Expired member whose expiry was yesterday (Check 1 test)
    const mExpiredYesterday = await prisma.member.create({
      data: {
        gymId: gymA.id,
        name: 'Expired Member Yesterday',
        phone: '9876510003',
        photo_url: '',
        plan: 'Monthly Gold',
        status: 'Expired',
        start_date: addCalendarDays(today, -31),
        expiry_date: targetExpired,
        pending_dues: 0,
        whatsappConsentStatus: 'CONSENTED',
        whatsappConsentPhone: '+919876510003',
        whatsappConsentSource: 'WALK_IN',
        whatsappConsentAt: new Date()
      }
    });

    // Fixture 4: Administratively Inactive member
    const mInactive = await prisma.member.create({
      data: {
        gymId: gymA.id,
        name: 'Inactive Admin Member',
        phone: '9876510004',
        photo_url: '',
        plan: 'Monthly Gold',
        status: 'Inactive',
        start_date: addCalendarDays(today, -23),
        expiry_date: target7Days,
        pending_dues: 0,
        whatsappConsentStatus: 'CONSENTED',
        whatsappConsentPhone: '+919876510004'
      }
    });

    // Fixture 5: Suspended member
    const mSuspended = await prisma.member.create({
      data: {
        gymId: gymA.id,
        name: 'Suspended Member',
        phone: '9876510005',
        photo_url: '',
        plan: 'Monthly Gold',
        status: 'Suspended',
        start_date: addCalendarDays(today, -27),
        expiry_date: target3Days,
        pending_dues: 0,
        whatsappConsentStatus: 'CONSENTED',
        whatsappConsentPhone: '+919876510005'
      }
    });

    // Fixture 6: Cancelled member
    const mCancelled = await prisma.member.create({
      data: {
        gymId: gymA.id,
        name: 'Cancelled Member',
        phone: '9876510006',
        photo_url: '',
        plan: 'Monthly Gold',
        status: 'Cancelled',
        start_date: addCalendarDays(today, -31),
        expiry_date: targetExpired,
        pending_dues: 0,
        whatsappConsentStatus: 'CONSENTED',
        whatsappConsentPhone: '+919876510006'
      }
    });

    // Fixture 7: Renewed member (expiry in future cycle +25 days)
    const mRenewed = await prisma.member.create({
      data: {
        gymId: gymA.id,
        name: 'Renewed Member',
        phone: '9876510007',
        photo_url: '',
        plan: 'Monthly Gold',
        status: 'Active',
        start_date: addCalendarDays(today, -5),
        expiry_date: addCalendarDays(today, 25),
        pending_dues: 0,
        whatsappConsentStatus: 'CONSENTED',
        whatsappConsentPhone: '+919876510007'
      }
    });

    // Fixture 8: Historical internal message (Check 2 test)
    // Has a fake/internal message record without Meta provider info
    const mInternalMsg = await prisma.member.create({
      data: {
        gymId: gymA.id,
        name: 'Internal Msg Member',
        phone: '9876510008',
        photo_url: '',
        plan: 'Monthly Gold',
        status: 'Active',
        start_date: addCalendarDays(today, -23),
        expiry_date: target7Days,
        pending_dues: 0,
        whatsappConsentStatus: 'CONSENTED',
        whatsappConsentPhone: '+919876510008'
      }
    });

    await prisma.message.create({
      data: {
        gymId: gymA.id,
        memberId: mInternalMsg.id,
        type: '7-day',
        templateName: 'gym_expiry_7_day_reminder',
        status: 'Recorded / Not Sent', // Internal only, not Meta dispatched
        provider: null,
        providerMessageId: null,
        sent_at: addCalendarDays(today, -1)
      }
    });

    // Fixture 9: Genuine previous Meta send in current cycle (Check 2 test)
    const mMetaSendCurrent = await prisma.member.create({
      data: {
        gymId: gymA.id,
        name: 'Meta Send Current Member',
        phone: '9876510009',
        photo_url: '',
        plan: 'Monthly Gold',
        status: 'Active',
        start_date: addCalendarDays(today, -23),
        expiry_date: target7Days,
        pending_dues: 0,
        whatsappConsentStatus: 'CONSENTED',
        whatsappConsentPhone: '+919876510009'
      }
    });

    await prisma.message.create({
      data: {
        gymId: gymA.id,
        memberId: mMetaSendCurrent.id,
        type: '7-day',
        templateName: 'gym_expiry_7_day_reminder',
        status: 'DELIVERED',
        provider: 'meta',
        providerMessageId: 'wamid.HBgLMzg3NjUxMDAwOQ==',
        providerStatus: 'delivered',
        deliveredAt: new Date(),
        sent_at: addCalendarDays(today, -1)
      }
    });

    // Fixture 10: Previous send from an older cycle (Check 2 test)
    // Current cycle start date is ~23 days ago. Message was sent 60 days ago in older cycle.
    const mMetaSendOlder = await prisma.member.create({
      data: {
        gymId: gymA.id,
        name: 'Meta Send Older Cycle Member',
        phone: '9876510010',
        photo_url: '',
        plan: 'Monthly Gold',
        status: 'Active',
        start_date: addCalendarDays(today, -23),
        expiry_date: target7Days,
        pending_dues: 0,
        whatsappConsentStatus: 'CONSENTED',
        whatsappConsentPhone: '+919876510010'
      }
    });

    await prisma.message.create({
      data: {
        gymId: gymA.id,
        memberId: mMetaSendOlder.id,
        type: '7-day',
        templateName: 'gym_expiry_7_day_reminder',
        status: 'DELIVERED',
        provider: 'meta',
        providerMessageId: 'wamid.HBgLMzg3NjUxMDAxMA==',
        providerStatus: 'delivered',
        deliveredAt: new Date(Date.now() - 60 * 24 * 60 * 60 * 1000),
        sent_at: addCalendarDays(today, -60)
      }
    });

    // Fixture 11: Member with Expiring Soon status and Pending Dues
    const mPendingDues = await prisma.member.create({
      data: {
        gymId: gymA.id,
        name: 'Pending Dues Expiring Member',
        phone: '9876510011',
        photo_url: '',
        plan: 'Monthly Gold',
        status: 'Expiring Soon',
        start_date: addCalendarDays(today, -15),
        expiry_date: addCalendarDays(today, 15),
        pending_dues: 500,
        due_date: addCalendarDays(today, -3),
        whatsappConsentStatus: 'CONSENTED',
        whatsappConsentPhone: '+919876510011'
      }
    });

    await prisma.payment.create({
      data: {
        gymId: gymA.id,
        memberId: mPendingDues.id,
        amount: 1000,
        mode: 'UPI',
        date: addCalendarDays(today, -15),
        status: 'Completed'
      }
    });

    // Fixture in Gym B for tenant isolation
    const mGymB = await prisma.member.create({
      data: {
        gymId: gymB.id,
        name: 'Gym B Member',
        phone: '9876510099',
        photo_url: '',
        plan: 'Monthly Gold',
        status: 'Active',
        start_date: addCalendarDays(today, -23),
        expiry_date: target7Days,
        pending_dues: 0,
        whatsappConsentStatus: 'CONSENTED',
        whatsappConsentPhone: '+919876510099'
      }
    });

    // ==========================================
    // RUN DRY-RUN EVALUATION
    // ==========================================
    console.log('\n--- Executing POST /api/automation/dry-run for Gym A ---');
    const dryRunRes = await apiRequest('/api/automation/dry-run', { method: 'POST', token: tokenAdminA });
    assert(dryRunRes.status === 200, 'Endpoint returned HTTP 200 OK');
    assert(dryRunRes.body.dryRun === true, 'dryRun field is true');

    const { reminders, overallSummary } = dryRunRes.body;

    // ==========================================
    // CHECK 1: MEMBER STATUS AUDIT
    // ==========================================
    console.log('\n--- CHECK 1: Member Status Eligibility Audit ---');

    // Test 1: Active member expiring in 7 days is ELIGIBLE
    const evalActive7d = reminders.sevenDay.candidates.find((c: any) => c.memberId === mActive7d.id);
    assert(evalActive7d && evalActive7d.eligibilityStatus === 'ELIGIBLE', 'Active member expiring in 7 days is ELIGIBLE');

    // Test 2: Expiring Soon member expiring in 3 days is ELIGIBLE (not blocked by status)
    const evalExpiringSoon3d = reminders.threeDay.candidates.find((c: any) => c.memberId === mExpiringSoon3d.id);
    assert(evalExpiringSoon3d && evalExpiringSoon3d.eligibilityStatus === 'ELIGIBLE', 'Expiring Soon member expiring in 3 days is ELIGIBLE (not blocked)');
    assert(!evalExpiringSoon3d?.blockReasons.some((r: string) => r.includes('Active status required')), 'Expiring Soon 3d has no "Active status required" block reason');

    // Test 3: Expired member whose expiry was yesterday is ELIGIBLE (not blocked by status)
    const evalExpiredYesterday = reminders.expired.candidates.find((c: any) => c.memberId === mExpiredYesterday.id);
    assert(evalExpiredYesterday && evalExpiredYesterday.eligibilityStatus === 'ELIGIBLE', 'Expired member whose expiry was yesterday is ELIGIBLE (not blocked)');
    assert(!evalExpiredYesterday?.blockReasons.some((r: string) => r.includes('Active status required')), 'Expired member yesterday has no "Active status required" block reason');

    // Test 4: Administratively Inactive member is excluded / not eligible
    const evalInactive = reminders.sevenDay.candidates.find((c: any) => c.memberId === mInactive.id);
    assert(!evalInactive, 'Administratively Inactive member is excluded from qualifying candidates');

    // Test 5: Suspended member is excluded / not eligible
    const evalSuspended = reminders.threeDay.candidates.find((c: any) => c.memberId === mSuspended.id);
    assert(!evalSuspended, 'Suspended member is excluded from qualifying candidates');

    // Test 6: Cancelled member is excluded / not eligible
    const evalCancelled = reminders.expired.candidates.find((c: any) => c.memberId === mCancelled.id);
    assert(!evalCancelled, 'Cancelled member is excluded from qualifying candidates');

    // Test 7: Renewed member (+25 days) is not in yesterday expired candidates
    const evalRenewedExp = reminders.expired.candidates.find((c: any) => c.memberId === mRenewed.id);
    assert(!evalRenewedExp, 'Renewed member (+25 days) is not in expired yesterday qualifying list');

    // Test 8: Expiring Soon member with Pending Dues is ELIGIBLE
    const evalPendingDues = reminders.pendingDues.candidates.find((c: any) => c.memberId === mPendingDues.id);
    assert(evalPendingDues && evalPendingDues.eligibilityStatus === 'ELIGIBLE', 'Expiring Soon member with pending dues is ELIGIBLE');
    assert(!evalPendingDues?.blockReasons.some((r: string) => r.includes('Active status required')), 'Pending dues member has no "Active status required" block reason');

    // ==========================================
    // CHECK 2: DUPLICATE AUDIT
    // ==========================================
    console.log('\n--- CHECK 2: Duplicate Prevention Audit ---');

    // Test 9: Historical fake/internal message does NOT block member
    const evalInternal = reminders.sevenDay.candidates.find((c: any) => c.memberId === mInternalMsg.id);
    assert(evalInternal && evalInternal.eligibilityStatus === 'ELIGIBLE', 'Member with historical internal message is NOT blocked (remains ELIGIBLE)');
    assert(evalInternal?.duplicateRisk.hasPriorSend === false, 'Internal message is not treated as verified WhatsApp send');

    // Test 10: Genuine previous Meta send in current cycle BLOCKS candidate
    const evalMetaCurrent = reminders.sevenDay.candidates.find((c: any) => c.memberId === mMetaSendCurrent.id);
    assert(evalMetaCurrent && evalMetaCurrent.eligibilityStatus === 'BLOCKED', 'Member with genuine Meta send in current cycle is BLOCKED');
    assert(evalMetaCurrent?.duplicateRisk.isCurrentCycleDuplicate === true, 'Duplicate risk identifies current cycle send');
    assert(evalMetaCurrent?.blockReasons.some((r: string) => r.includes('Possible duplicate')), 'Block reason explicitly specifies possible duplicate');

    // Test 11: Previous Meta send from an older cycle does NOT block candidate
    const evalMetaOlder = reminders.sevenDay.candidates.find((c: any) => c.memberId === mMetaSendOlder.id);
    assert(evalMetaOlder && evalMetaOlder.eligibilityStatus === 'ELIGIBLE', 'Member with prior Meta send from an older cycle is NOT blocked (remains ELIGIBLE)');
    assert(evalMetaOlder?.duplicateRisk.hasOlderCycleSend === true, 'Older cycle send is detected in duplicateRisk');
    assert(Boolean(evalMetaOlder?.duplicateRisk.cycleRiskNote), 'Cycle risk note is reported for older cycle send');
    assert(reminders.sevenDay.possibleDuplicateWarnings.some((w: string) => w.includes('Prior send in older cycle')), 'Warning reported in group for older cycle send');

    // ==========================================
    // CHECK 3: RESPONSE CONSISTENCY
    // ==========================================
    console.log('\n--- CHECK 3: Response Consistency & Totals Verification ---');

    const groups = [
      { name: 'sevenDay', data: reminders.sevenDay },
      { name: 'threeDay', data: reminders.threeDay },
      { name: 'expired', data: reminders.expired },
      { name: 'pendingDues', data: reminders.pendingDues }
    ];

    let sumQualifying = 0;
    let sumEligible = 0;
    let sumBlocked = 0;

    for (const g of groups) {
      const { qualifyingCount, eligibleCount, blockedCount, candidates } = g.data;
      assert(qualifyingCount === candidates.length, `${g.name}: qualifyingCount (${qualifyingCount}) equals candidates.length (${candidates.length})`);
      assert(eligibleCount + blockedCount === qualifyingCount, `${g.name}: eligibleCount (${eligibleCount}) + blockedCount (${blockedCount}) === qualifyingCount (${qualifyingCount})`);
      sumQualifying += qualifyingCount;
      sumEligible += eligibleCount;
      sumBlocked += blockedCount;
    }

    assert(overallSummary.totalQualifyingCandidates === sumQualifying, `overallSummary.totalQualifyingCandidates (${overallSummary.totalQualifyingCandidates}) equals sum of group counts (${sumQualifying})`);
    assert(overallSummary.totalEligible === sumEligible, `overallSummary.totalEligible (${overallSummary.totalEligible}) equals sum of group eligible counts (${sumEligible})`);
    assert(overallSummary.totalBlocked === sumBlocked, `overallSummary.totalBlocked (${overallSummary.totalBlocked}) equals sum of group blocked counts (${sumBlocked})`);
    assert(overallSummary.totalEligible + overallSummary.totalBlocked === overallSummary.totalQualifyingCandidates, 'overallSummary totalEligible + totalBlocked === totalQualifyingCandidates');

    // ==========================================
    // CHECK 4: TENANT ISOLATION
    // ==========================================
    console.log('\n--- CHECK 4: Tenant Isolation ---');
    const dryRunResB = await apiRequest('/api/automation/dry-run', { method: 'POST', token: tokenAdminB });
    assert(dryRunResB.status === 200, 'Gym B admin dry run returns 200');
    const candB7 = dryRunResB.body.reminders.sevenDay.candidates;
    assert(candB7.some((c: any) => c.memberId === mGymB.id), 'Gym B sees its own member');
    assert(!candB7.some((c: any) => c.memberId === mActive7d.id), 'Gym B CANNOT see Gym A member');

    // ==========================================
    // CHECK 5: READ-ONLY GUARANTEE
    // ==========================================
    console.log('\n--- CHECK 5: Read-Only Guarantee (Zero records created by repeated dry runs) ---');
    // Run 3 additional dry runs
    await apiRequest('/api/automation/dry-run', { method: 'POST', token: tokenAdminA });
    await apiRequest('/api/automation/dry-run', { method: 'POST', token: tokenAdminA });
    await apiRequest('/api/automation/dry-run', { method: 'POST', token: tokenAdminB });

    const finalMessageCount = await prisma.message.count();
    const finalAuditLogCount = await prisma.auditLog.count();

    // Exactly 3 test messages were created during setup (Fixture 8, 9, 10)
    assert(finalMessageCount === initialMessageCount + 3, `Message table count strictly unchanged by dry runs (${finalMessageCount} === ${initialMessageCount + 3})`);
    assert(finalAuditLogCount === initialAuditLogCount, `AuditLog table count strictly unchanged by dry runs (${finalAuditLogCount} === ${initialAuditLogCount})`);

  } finally {
    // ==========================================
    // CLEANUP TEST FIXTURES
    // ==========================================
    console.log('\n--- Cleaning up test fixtures in correct relational order ---');
    const gymIds = [gymA.id, gymB.id];
    await prisma.reminderConfig.deleteMany({ where: { gymId: { in: gymIds } } });
    await prisma.message.deleteMany({ where: { gymId: { in: gymIds } } });
    await prisma.payment.deleteMany({ where: { gymId: { in: gymIds } } });
    await prisma.member.deleteMany({ where: { gymId: { in: gymIds } } });
    await prisma.membershipPlan.deleteMany({ where: { gymId: { in: gymIds } } });
    if (adminA && adminB) {
      await prisma.user.deleteMany({ where: { id: { in: [adminA.id, adminB.id] } } });
    }
    await prisma.gym.deleteMany({ where: { id: { in: gymIds } } });
    console.log('Cleaned up test fixtures.');
  }

  console.log(`\n=== ALL PHASE A4.5B TESTS COMPLETED: ${failures === 0 ? 'ALL PASSED' : failures + ' FAILED'} ===`);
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
