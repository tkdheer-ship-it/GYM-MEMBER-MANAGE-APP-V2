import { PrismaClient } from '@prisma/client';
import jwt from 'jsonwebtoken';
import dotenv from 'dotenv';
import http from 'http';
import { assertSafeForTestMutations } from './test-safety-guard';

dotenv.config();

const prisma = new PrismaClient();
const SESSION_SECRET = process.env.SESSION_SECRET || 'replace-with-a-long-random-secret';
const PORT = 3000;

async function runTests() {
  assertSafeForTestMutations('Phase A4.4C tests');
  console.log('--- STARTING PHASE A4.4C AUTOMATED TESTS ---');
  let failures = 0;

  function assert(condition: boolean, msg: string) {
    if (condition) {
      console.log(`  ✓ ${msg}`);
    } else {
      console.error(`  ✗ FAIL: ${msg}`);
      failures++;
    }
  }

  // 1. Check existing ReminderConfigs across real gyms
  console.log('\nTest 1: Existing ReminderConfigs & Overdue Preservation');
  const ironParadise = await prisma.gym.findUnique({
    where: { slug: 'iron-paradise' },
    include: { reminderConfigs: true }
  });
  assert(!!ironParadise, 'Iron Paradise gym exists');
  if (ironParadise) {
    const rc7 = ironParadise.reminderConfigs.find(r => r.type === '7-day');
    const rc3 = ironParadise.reminderConfigs.find(r => r.type === '3-day');
    const rcExpired = ironParadise.reminderConfigs.find(r => r.type === 'expired');
    const rcPendingDues = ironParadise.reminderConfigs.find(r => r.type === 'pending-dues');
    const rcOverdue = ironParadise.reminderConfigs.find(r => r.type === 'overdue');

    assert(rc7?.is_active === true, '7-day config preserved as active for Iron Paradise');
    assert(rc3?.is_active === true, '3-day config preserved as active for Iron Paradise');
    assert(rcExpired?.is_active === false, 'New expired config defaults to inactive (false)');
    assert(rcPendingDues?.is_active === false, 'New pending-dues config defaults to inactive (false)');
    assert(rcOverdue !== undefined, 'Legacy overdue config is preserved');
  }

  // 2. Count messages before any operations
  const initialMessageCount = await prisma.message.count();
  console.log(`\nInitial message count in DB: ${initialMessageCount}`);

  // 3. Create isolated Test Gym A and Test Gym B for multi-tenant and role testing
  const runId = Date.now();
  console.log(`\nSetting up test gyms for run: ${runId}`);
  
  const gymA = await prisma.gym.create({
    data: {
      name: `Settings Gym A ${runId}`,
      slug: `settings-gym-a-${runId}`,
      phone: '9876543201',
      status: 'active'
    }
  });

  const gymB = await prisma.gym.create({
    data: {
      name: `Settings Gym B ${runId}`,
      slug: `settings-gym-b-${runId}`,
      phone: '9876543202',
      status: 'active'
    }
  });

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

  // 4. Test GET /api/reminder-configs creates 4 default configs if missing
  console.log('\nTest 2: GET /api/reminder-configs provisions 4 independent settings');
  const getConfigsA1 = await apiRequest('/api/reminder-configs', { token: tokenAdminA });
  if (getConfigsA1.status !== 200) {
    console.error('getConfigsA1 failed with:', getConfigsA1.status, getConfigsA1.body);
  }
  assert(getConfigsA1.status === 200, 'GET /api/reminder-configs returns 200');
  assert(Array.isArray(getConfigsA1.body), 'Response is an array of configs');
  
  if (Array.isArray(getConfigsA1.body)) {
    const typesA = getConfigsA1.body.map((c: any) => c.type);
    assert(typesA.includes('7-day'), 'Includes 7-day');
    assert(typesA.includes('3-day'), 'Includes 3-day');
    assert(typesA.includes('expired'), 'Includes expired');
    assert(typesA.includes('pending-dues'), 'Includes pending-dues');

    const conf7A = getConfigsA1.body.find((c: any) => c.type === '7-day');
    const conf3A = getConfigsA1.body.find((c: any) => c.type === '3-day');
    const confExpiredA = getConfigsA1.body.find((c: any) => c.type === 'expired');
    const confPendingA = getConfigsA1.body.find((c: any) => c.type === 'pending-dues');

    assert(conf7A?.is_active === true, '7-day default is active (true)');
    assert(conf3A?.is_active === true, '3-day default is active (true)');
    assert(confExpiredA?.is_active === false, 'expired default is inactive (false)');
    assert(confPendingA?.is_active === false, 'pending-dues default is inactive (false)');
  }

  // 5. Test Unauthorized User (staff role) cannot update reminder configs (403)
  console.log('\nTest 3: Role Authorization - Staff role returns 403 on update');
  const putStaff = await apiRequest('/api/reminder-configs/expired', {
    method: 'PUT',
    token: tokenStaffA,
    body: { is_active: true }
  });
  assert(putStaff.status === 403, 'Staff user received 403 Forbidden');

  // 6. Test Invalid config type rejected (400)
  console.log('\nTest 4: Invalid config type rejection');
  const putInvalid = await apiRequest('/api/reminder-configs/invalid-type-xyz', {
    method: 'PUT',
    token: tokenAdminA,
    body: { is_active: true }
  });
  assert(putInvalid.status === 400, 'Invalid config type returns 400 Bad Request');

  // 7. Update Gym A's settings and verify tenant isolation against Gym B
  console.log('\nTest 5: Tenant Isolation & Independent Updates');
  // Initialize Gym B configs first
  await apiRequest('/api/reminder-configs', { token: tokenAdminB });

  // Update Gym A: activate expired, activate pending-dues, deactivate 7-day
  const updateExpA = await apiRequest('/api/reminder-configs/expired', {
    method: 'PUT',
    token: tokenAdminA,
    body: { is_active: true }
  });
  assert(updateExpA.status === 200 && updateExpA.body.is_active === true, 'Gym A expired updated to true');

  const updatePendingA = await apiRequest('/api/reminder-configs/pending-dues', {
    method: 'PUT',
    token: tokenAdminA,
    body: { is_active: true }
  });
  assert(updatePendingA.status === 200 && updatePendingA.body.is_active === true, 'Gym A pending-dues updated to true');

  const update7DayA = await apiRequest('/api/reminder-configs/7-day', {
    method: 'PUT',
    token: tokenAdminA,
    body: { is_active: false }
  });
  assert(update7DayA.status === 200 && update7DayA.body.is_active === false, 'Gym A 7-day updated to false');

  // Now verify Gym B remains completely unchanged
  const getConfigsB = await apiRequest('/api/reminder-configs', { token: tokenAdminB });
  const conf7B = getConfigsB.body.find((c: any) => c.type === '7-day');
  const confExpiredB = getConfigsB.body.find((c: any) => c.type === 'expired');
  const confPendingB = getConfigsB.body.find((c: any) => c.type === 'pending-dues');

  assert(conf7B?.is_active === true, 'Gym B 7-day remains active (true)');
  assert(confExpiredB?.is_active === false, 'Gym B expired remains inactive (false)');
  assert(confPendingB?.is_active === false, 'Gym B pending-dues remains inactive (false)');

  // 8. Reload / Persistence: Fetch Gym A configs again
  console.log('\nTest 6: Persistence across requests for Gym A');
  const getConfigsA2 = await apiRequest('/api/reminder-configs', { token: tokenAdminA });
  const conf7A2 = getConfigsA2.body.find((c: any) => c.type === '7-day');
  const conf3A2 = getConfigsA2.body.find((c: any) => c.type === '3-day');
  const confExpiredA2 = getConfigsA2.body.find((c: any) => c.type === 'expired');
  const confPendingA2 = getConfigsA2.body.find((c: any) => c.type === 'pending-dues');

  assert(conf7A2?.is_active === false, 'Gym A reloaded 7-day is false');
  assert(conf3A2?.is_active === true, 'Gym A reloaded 3-day is true');
  assert(confExpiredA2?.is_active === true, 'Gym A reloaded expired is true');
  assert(confPendingA2?.is_active === true, 'Gym A reloaded pending-dues is true');

  // 9. Check Preview Endpoint reflects saved states for all four groups
  console.log('\nTest 7: Preview Groups reflect saved ReminderConfig states');
  const previewA = await apiRequest('/api/reminders/expiry/preview', { token: tokenAdminA });
  assert(previewA.status === 200, 'Preview endpoint returns 200');

  const groupsA = previewA.body.groups;
  assert(groupsA.sevenDay.configActive === false, 'sevenDay group configActive is false');
  assert(groupsA.sevenDay.configLabel === 'Preference Disabled', 'sevenDay group displays "Preference Disabled"');

  assert(groupsA.threeDay.configActive === true, 'threeDay group configActive is true');
  assert(groupsA.threeDay.configLabel === 'Saved: Enabled', 'threeDay group displays "Saved: Enabled"');

  assert(groupsA.expired.configActive === true, 'expired group configActive is true');
  assert(groupsA.expired.configLabel === 'Saved: Enabled', 'expired group displays "Saved: Enabled"');

  assert(groupsA.pendingDues.configActive === true, 'pendingDues group configActive is true');
  assert(groupsA.pendingDues.configLabel === 'Saved: Enabled', 'pendingDues group displays "Saved: Enabled"');

  // Check Preview Endpoint for Gym B (defaults)
  const previewB = await apiRequest('/api/reminders/expiry/preview', { token: tokenAdminB });
  const groupsB = previewB.body.groups;
  assert(groupsB.sevenDay.configActive === true, 'Gym B sevenDay group configActive is true');
  assert(groupsB.sevenDay.configLabel === 'Saved: Enabled', 'Gym B sevenDay group displays "Saved: Enabled"');

  assert(groupsB.threeDay.configActive === true, 'Gym B threeDay group configActive is true');
  assert(groupsB.threeDay.configLabel === 'Saved: Enabled', 'Gym B threeDay group displays "Saved: Enabled"');

  assert(groupsB.expired.configActive === false, 'Gym B expired group configActive is false');
  assert(groupsB.expired.configLabel === 'Preference Disabled', 'Gym B expired group displays "Preference Disabled"');

  assert(groupsB.pendingDues.configActive === false, 'Gym B pendingDues group configActive is false');
  assert(groupsB.pendingDues.configLabel === 'Preference Disabled', 'Gym B pendingDues group displays "Preference Disabled"');

  // 10. Verify approved Meta template names are preserved
  console.log('\nTest 8: Approved template names & languages preserved');
  assert(groupsA.sevenDay.templateName === 'gym_expiry_7_day_reminder', '7-day template name matches');
  assert(groupsA.threeDay.templateName === 'gym_expiry_3_day_reminder', '3-day template name matches');
  assert(groupsA.expired.templateName === 'gym_membership_expired_reminder', 'expired template name matches');
  assert(groupsA.pendingDues.templateName === 'gym_pending_dues_reminder', 'pending-dues template name matches');

  // 11. Audit log verification for config update
  console.log('\nTest 9: AuditLog recorded config changes');
  const auditLogs = await prisma.auditLog.findMany({
    where: {
      gymId: gymA.id,
      action: 'REMINDER_CONFIG_UPDATED'
    }
  });
  assert(auditLogs.length >= 3, `Found ${auditLogs.length} audit logs for Gym A config updates`);

  // 12. Verify no messages were dispatched
  console.log('\nTest 10: Dispatch Safeguard - No messages dispatched');
  const finalMessageCount = await prisma.message.count();
  assert(finalMessageCount === initialMessageCount, `Message count unchanged (${initialMessageCount} === ${finalMessageCount})`);

  // Clean up only our test run's records
  await prisma.auditLog.deleteMany({ where: { gymId: { in: [gymA.id, gymB.id] } } });
  await prisma.reminderConfig.deleteMany({ where: { gymId: { in: [gymA.id, gymB.id] } } });
  await prisma.user.deleteMany({ where: { id: { in: [adminA.id, staffA.id, adminB.id] } } });
  await prisma.gym.deleteMany({ where: { id: { in: [gymA.id, gymB.id] } } });
  console.log('Cleaned up test run artifacts.');

  console.log(`\n--- TESTS COMPLETE: ${failures === 0 ? 'ALL PASSED' : failures + ' FAILED'} ---`);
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
